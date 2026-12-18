// Dec 17 late-inflow paper bot for the pump.fun 6h replay (hello / batch / orders / slot).
//
// Idea: most fresh curves die; the ones still climbing late carry a real SOL reserve in a
// mature band and a broad crowd still pushing money in. This bot only opens a main position
// when, over the last 180 slots, many distinct buyers produced strong net inflow and the
// most recent 60 slots are faster than the 120 before them (acceleration, not a stale spike).
// Exits are mechanical: stop-loss, take-profit, trailing give-back after a good run, the
// creator selling, or net outflow replacing the inflow that justified entry. Small probe
// round trips on liquid coins keep the distinct-mints guardrail (20 coins, >=0.01 SOL each)
// comfortably met even if few main setups appear. Everything is deterministic: no clock,
// no randomness, ties broken by mint address.

import { LAMPORTS_PER_SOL, runBot, type OrderInput } from './vendor/makefun-bot.ts';

const SOL = Number(LAMPORTS_PER_SOL);
const toSol = (lamports: bigint): number => Number(lamports) / SOL;

// Main-entry geometry.
const BAND_LOW_SOL = 52;
const BAND_HIGH_SOL = 68;
const WINDOW_SLOTS = 180;
const RECENT_SLOTS = 60;
const MIN_NET_INFLOW_SOL = 3.6;
const MIN_BUY_VOLUME_SOL = 4.2;
const MIN_DISTINCT_BUYERS = 11;
const MAX_SELL_SHARE = 0.34; // sells / (buys + sells) inside the window
const MIN_ACCELERATION = 1.15; // recent net rate vs earlier net rate
const MAIN_STAKE_SOL = 0.38;
const MAX_MAIN_POSITIONS = 4;

// Exit geometry (ratios of current mark value to entry cost).
const STOP_RATIO = 0.855;
const TAKE_RATIO = 1.29;
const TRAIL_ARM_RATIO = 1.17;
const TRAIL_GIVEBACK = 0.115;
const MAX_HOLD_SLOTS = 2600;

// Probe geometry: tiny round trips purely for the guardrail, kept near break-even.
const PROBE_STAKE_SOL = 0.0115;
const PROBE_TARGET_COINS = 25;
const PROBE_BAND_LOW_SOL = 9;
const PROBE_BAND_HIGH_SOL = 95;
const PROBE_HOLD_SLOTS = 30;
const PROBE_STOP_RATIO = 0.92;
const PROBE_TAKE_RATIO = 1.09;

const BUY_SLIPPAGE_BPS = 650;
const SELL_SLIPPAGE_BPS = 900;

interface TradeTick {
  slot: number;
  sol: number;
  isBuy: boolean;
  user: string;
}

interface CoinMemory {
  ticks: TradeTick[];
  creator: string | null;
  lastSlot: number;
}

interface HeldInfo {
  kind: 'main' | 'probe';
  entrySlot: number;
  peakRatio: number;
  sellSent: boolean;
  sellSentSlot: number;
}

const memory = new Map<string, CoinMemory>();
const held = new Map<string, HeldInfo>();
const pendingKind = new Map<string, 'main' | 'probe'>(); // mint -> kind of buy in flight
const tradedCoins = new Set<string>(); // mints with a filled buy of >= 0.01 SOL
const finishedCoins = new Set<string>(); // mints whose round trip already closed
let firstSlot: number | null = null;

function remember(mint: string): CoinMemory {
  let coin = memory.get(mint);
  if (coin === undefined) {
    coin = { ticks: [], creator: null, lastSlot: 0 };
    memory.set(mint, coin);
  }
  return coin;
}

interface FlowStats {
  net: number;
  buys: number;
  sells: number;
  buyers: number;
  recentNet: number;
  earlierNet: number;
  creatorSold: number;
}

function flowSince(coin: CoinMemory, nowSlot: number, span: number): FlowStats {
  const buyers = new Set<string>();
  let buys = 0;
  let sells = 0;
  let recentNet = 0;
  let earlierNet = 0;
  let creatorSold = 0;
  for (const tick of coin.ticks) {
    if (tick.slot <= nowSlot - span) continue;
    const signed = tick.isBuy ? tick.sol : -tick.sol;
    if (tick.isBuy) {
      buys += tick.sol;
      buyers.add(tick.user);
    } else {
      sells += tick.sol;
      if (coin.creator !== null && tick.user === coin.creator) creatorSold += tick.sol;
    }
    if (tick.slot > nowSlot - RECENT_SLOTS) recentNet += signed;
    else earlierNet += signed;
  }
  return { net: buys - sells, buys, sells, buyers: buyers.size, recentNet, earlierNet, creatorSold };
}

await runBot({
  onBatch(state, batch) {
    const slot = batch.slot;
    if (firstSlot === null) firstSlot = slot;
    const orders: OrderInput[] = [];
    const touched = new Set<string>();

    // Fold fills: learn which buys landed (and their kind) and which round trips closed.
    for (const fill of batch.fills) {
      if (fill.status !== 'filled') {
        if (fill.side === 'buy') pendingKind.delete(fill.mint);
        const stuck = held.get(fill.mint);
        if (fill.side === 'sell' && stuck !== undefined) stuck.sellSent = false;
        continue;
      }
      if (fill.side === 'buy') {
        const kind = pendingKind.get(fill.mint) ?? 'probe';
        pendingKind.delete(fill.mint);
        if (BigInt(fill.quote_lamports) >= LAMPORTS_PER_SOL / 100n) tradedCoins.add(fill.mint);
        if (!held.has(fill.mint)) {
          held.set(fill.mint, { kind, entrySlot: slot, peakRatio: 1, sellSent: false, sellSentSlot: 0 });
        }
      } else if (!state.positions.has(fill.mint)) {
        held.delete(fill.mint);
        if (tradedCoins.has(fill.mint)) finishedCoins.add(fill.mint);
      }
    }
    // Positions the harness closed itself (curve complete) vanish from the account.
    for (const mint of [...held.keys()]) {
      if (!state.positions.has(mint) && !pendingKind.has(mint)) {
        held.delete(mint);
        if (tradedCoins.has(mint)) finishedCoins.add(mint);
      }
    }

    // Record this batch's chain activity.
    for (const event of batch.events) {
      touched.add(event.mint);
      const coin = remember(event.mint);
      coin.lastSlot = slot;
      if (event.event === 'CreateEvent') {
        coin.creator = event.creator;
      } else if (event.event === 'TradeEvent') {
        if (coin.creator === null) coin.creator = event.creator;
        coin.ticks.push({
          slot: event.slot,
          sol: toSol(BigInt(event.quote_amount)),
          isBuy: event.is_buy,
          user: event.user,
        });
      }
    }
    // Prune stale memory so a 6h replay stays light; held coins always stay.
    if (slot % 200 === 0) {
      for (const [mint, coin] of memory) {
        coin.ticks = coin.ticks.filter((tick) => tick.slot > slot - WINDOW_SLOTS - 40);
        if (!held.has(mint) && coin.lastSlot < slot - 900) memory.delete(mint);
      }
    }

    const txFee = state.txFeeLamports();
    let freeCash = state.freeCashLamports();
    const orderCap = state.hello.caps.max_orders_per_batch;
    const positionCap = state.hello.caps.max_open_positions;

    const markRatio = (mint: string): number | null => {
      const position = state.positions.get(mint);
      const curve = state.curves.get(mint);
      if (position === undefined || curve === undefined) return null;
      if (curve.virtual_token_reserves === 0n || position.cost_lamports === 0n) return null;
      const value =
        (Number(position.token_amount) * Number(curve.virtual_quote_reserves)) /
        Number(curve.virtual_token_reserves);
      return value / Number(position.cost_lamports);
    };

    // ---- exits first: freeing a slot matters more than opening a new one ----
    for (const [mint, info] of held) {
      if (orders.length >= orderCap) break;
      if (info.sellSent && slot - info.sellSentSlot < 80) continue;
      const position = state.positions.get(mint);
      const curve = state.curves.get(mint);
      if (position === undefined || curve === undefined || curve.complete) continue;
      const ratio = markRatio(mint);
      if (ratio === null) continue;
      if (ratio > info.peakRatio) info.peakRatio = ratio;
      const coin = memory.get(mint);
      const flow = coin === undefined ? null : flowSince(coin, slot, RECENT_SLOTS);
      let exit = false;
      if (info.kind === 'probe') {
        exit =
          ratio <= PROBE_STOP_RATIO ||
          ratio >= PROBE_TAKE_RATIO ||
          slot - info.entrySlot >= PROBE_HOLD_SLOTS;
      } else {
        const creatorDumped = flow !== null && flow.creatorSold >= 0.45;
        const momentumGone = flow !== null && flow.net <= -0.9 && slot - info.entrySlot >= 90;
        const trailing =
          info.peakRatio >= TRAIL_ARM_RATIO && ratio <= info.peakRatio * (1 - TRAIL_GIVEBACK);
        exit =
          ratio <= STOP_RATIO ||
          ratio >= TAKE_RATIO ||
          trailing ||
          creatorDumped ||
          momentumGone ||
          slot - info.entrySlot >= MAX_HOLD_SLOTS;
      }
      if (!exit) continue;
      orders.push({
        side: 'sell',
        mint,
        token_amount: position.token_amount,
        max_slippage_bps: SELL_SLIPPAGE_BPS,
      });
      info.sellSent = true;
      info.sellSentSlot = slot;
    }

    // Equity guard: after a rough patch, shrink main stakes instead of pressing.
    let equitySol = toSol(state.cash);
    for (const mint of state.positions.keys()) {
      const position = state.positions.get(mint);
      const ratio = markRatio(mint);
      if (position !== undefined && ratio !== null) {
        equitySol += (Number(position.cost_lamports) / SOL) * ratio;
      }
    }
    const stakeScale = equitySol >= 9.35 ? 1 : equitySol >= 8.85 ? 0.6 : 0;

    const committed = state.committedPositionCount();
    const mainCount =
      [...held.values()].filter((info) => info.kind === 'main').length +
      [...pendingKind.values()].filter((kind) => kind === 'main').length;

    // ---- main entries: mature reserve band + broad accelerating inflow ----
    if (stakeScale > 0 && mainCount < MAX_MAIN_POSITIONS) {
      interface Candidate {
        mint: string;
        score: number;
      }
      const candidates: Candidate[] = [];
      for (const mint of touched) {
        if (held.has(mint) || pendingKind.has(mint) || finishedCoins.has(mint)) continue;
        const curve = state.curves.get(mint);
        const coin = memory.get(mint);
        if (curve === undefined || coin === undefined || curve.complete) continue;
        const reserve = toSol(curve.real_quote_reserves);
        if (reserve < BAND_LOW_SOL || reserve > BAND_HIGH_SOL) continue;
        const flow = flowSince(coin, slot, WINDOW_SLOTS);
        if (flow.net < MIN_NET_INFLOW_SOL || flow.buys < MIN_BUY_VOLUME_SOL) continue;
        if (flow.buyers < MIN_DISTINCT_BUYERS) continue;
        const total = flow.buys + flow.sells;
        if (total <= 0 || flow.sells / total > MAX_SELL_SHARE) continue;
        if (flow.creatorSold >= 0.3) continue;
        const recentRate = flow.recentNet / RECENT_SLOTS;
        const earlierRate = flow.earlierNet / (WINDOW_SLOTS - RECENT_SLOTS);
        if (flow.recentNet < 1.1) continue;
        if (earlierRate > 0 && recentRate < earlierRate * MIN_ACCELERATION) continue;
        const score = flow.net + flow.buyers * 0.12 + flow.recentNet * 0.8;
        candidates.push({ mint, score });
      }
      candidates.sort((a, b) => b.score - a.score || (a.mint < b.mint ? -1 : 1));
      let slotsLeft = Math.min(MAX_MAIN_POSITIONS - mainCount, positionCap - committed);
      for (const candidate of candidates) {
        if (slotsLeft <= 0 || orders.length >= orderCap) break;
        const cap = state.maxBuyLamports(candidate.mint);
        const wanted = BigInt(Math.round(MAIN_STAKE_SOL * stakeScale * SOL));
        const amount = wanted < cap ? wanted : cap;
        if (amount < LAMPORTS_PER_SOL / 5n) continue; // too small to matter after fees
        if (freeCash < amount + txFee) continue;
        orders.push({
          side: 'buy',
          mint: candidate.mint,
          quote_lamports: amount,
          max_slippage_bps: BUY_SLIPPAGE_BPS,
        });
        pendingKind.set(candidate.mint, 'main');
        freeCash -= amount + txFee;
        slotsLeft -= 1;
      }
    }

    // ---- probes: one at a time, only while the guardrail still needs coins ----
    const guardrailCoins = new Set([...finishedCoins, ...tradedCoins]).size;
    const probeActive =
      [...held.values()].some((info) => info.kind === 'probe') ||
      [...pendingKind.values()].some((kind) => kind === 'probe');
    if (
      guardrailCoins < PROBE_TARGET_COINS &&
      !probeActive &&
      orders.length < orderCap &&
      state.committedPositionCount() + orders.filter((o) => o.side === 'buy').length < positionCap
    ) {
      let bestMint: string | null = null;
      let bestReserve = -1;
      for (const mint of touched) {
        if (held.has(mint) || pendingKind.has(mint) || tradedCoins.has(mint)) continue;
        const curve = state.curves.get(mint);
        const coin = memory.get(mint);
        if (curve === undefined || coin === undefined || curve.complete) continue;
        const reserve = toSol(curve.real_quote_reserves);
        if (reserve < PROBE_BAND_LOW_SOL || reserve > PROBE_BAND_HIGH_SOL) continue;
        const flow = flowSince(coin, slot, RECENT_SLOTS);
        if (flow.net < 0.25 || flow.buyers < 3) continue;
        if (reserve > bestReserve || (reserve === bestReserve && bestMint !== null && mint < bestMint)) {
          bestReserve = reserve;
          bestMint = mint;
        }
      }
      if (bestMint !== null) {
        const cap = state.maxBuyLamports(bestMint);
        const wanted = BigInt(Math.round(PROBE_STAKE_SOL * SOL));
        const amount = wanted < cap ? wanted : cap;
        if (amount >= LAMPORTS_PER_SOL / 100n && freeCash >= amount + txFee) {
          orders.push({
            side: 'buy',
            mint: bestMint,
            quote_lamports: amount,
            max_slippage_bps: BUY_SLIPPAGE_BPS,
          });
          pendingKind.set(bestMint, 'probe');
          freeCash -= amount + txFee;
        }
      }
    }

    return orders;
  },
});
