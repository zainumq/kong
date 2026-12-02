// $KONG sale page — KONG V2 frontend (vanilla JS + ethers.js v6).
//
// Live sale: KongSaleV2 on BSC mainnet (deployed 2 Dec 2026, freeze
// v2.3.8, source verified exact_match on BscScan + Sourcify).
// Sale window: 3 Dec 2026 00:00 WIB – 2 Jan 2027 00:00 WIB (30 days),
// refund window 2–16 Jan 2027 if the sale does not finalize.
//
// This page WRITES through the user's wallet (approve USDT, mintPass,
// claim, refund, claimReferral) — every write needs an explicit user
// click and a wallet confirmation. All READS go through the public RPC
// list below (never through the wallet provider), so the sale status
// loads even before a wallet is connected.
//
// Minting requires a Binance Agent ID (agentId.balanceOf > 0) and is
// capped at 10 shares per wallet (cumulative, mintedByWallet). Referrer
// rules (KongSaleV2 L524-528): address(0) for none; self-referral
// reverts; a referrer holding no pass at mint time is silently ignored.

import { ethers } from "https://cdn.jsdelivr.net/npm/ethers@6.13.5/+esm";
import {
  KONG_TOKEN_ADDRESS,
  KONG_SALE_ADDRESS,
  KONG_PASS_ADDRESS,
  KONG_DISTRIBUTOR_ADDRESS,
  SAFE_ADDRESS,
  USDT_ADDRESS,
  AGENT_ID_ADDRESS,
  AGENT_ID_ABI,
  CHAIN_ID,
  CHAIN_ID_HEX,
  BSC_CHAIN_PARAMS,
  RPC_URLS,
  BSCSCAN_BASE,
  ZERO_ADDRESS,
  SALE_START,
  SALE_DEADLINE,
  REFUND_DEADLINE,
  SALE_START_LABEL,
  SALE_DEADLINE_LABEL,
  MAX_SHARES,
  MAX_PER_WALLET,
  TIERS,
  KONG_SALE_ABI,
  KONG_PASS_ABI,
  ERC20_ABI,
  PASS_SCAN_CAP,
  AGENTQUEST_ADDRESS,
  AGENTQUEST_ABI,
  AGENTQUEST_QUESTS,
  SALE_POLL_MS,
} from "./config.js";

const $ = (id) => document.getElementById(id);

const TRANSFER_TOPIC = ethers.id("Transfer(address,address,uint256)");
const shortAddress = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const bscscanAddress = (addr) => `${BSCSCAN_BASE}/address/${addr}`;
const bscscanTx = (hash) => `${BSCSCAN_BASE}/tx/${hash}`;

const fmtKong = (value) =>
  `${Number(ethers.formatUnits(value, 18)).toLocaleString("en-US")} KONG`;
const fmtUsdt = (value, decimals = 18) =>
  `${Number(ethers.formatUnits(value, decimals)).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} USDT`;
const fmtInt = (n) => Number(n).toLocaleString("en-US");

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let walletProvider = null; // ethers.BrowserProvider (user's wallet)
let signer = null;
let account = null; // checksummed address
let walletChainId = null;
let qty = 1;
let busy = false; // a write is in flight

// Live sale state, refreshed from the chain every SALE_POLL_MS.
const sale = {
  sharesSold: null,
  totalRaised: null,
  saleActive: null,
  refundActive: null,
  finalized: null,
  seeded: null,
  currentPrice: null, // USDT for the next share, or null
};

// Live per-wallet state.
const wallet = {
  hasAgentId: null, // Agent ID balanceOf > 0
  mintedByWallet: null, // shares already minted by this wallet (cap 10)
  usdtBalance: null,
  usdtAllowance: null,
  passBalance: null,
  passes: null, // [{ tokenId, tier, claimable, paidFor }] or null
  referralEarned: null,
  referralClaimable: null,
  agentQuestCount: null, // AgentQuest badges held (0-4), null when unknown
  agentQuestClaimed: null, // [bool x4] per-quest claimed flags
};

// Live mint quote for the current qty (null until loaded).
const quote = {
  totalUsdt: null, // bigint (18 decimals)
  totalKong: null, // bigint (18 decimals)
};

// Read-only providers, tried in order until one answers.
const readProviders = RPC_URLS.map((url) => new ethers.JsonRpcProvider(url, CHAIN_ID));

function saleContract(provider) {
  return new ethers.Contract(KONG_SALE_ADDRESS, KONG_SALE_ABI, provider);
}
function passContract(provider) {
  return new ethers.Contract(KONG_PASS_ADDRESS, KONG_PASS_ABI, provider);
}
function usdtContract(provider) {
  return new ethers.Contract(USDT_ADDRESS, ERC20_ABI, provider);
}
function agentIdContract(provider) {
  return new ethers.Contract(AGENT_ID_ADDRESS, AGENT_ID_ABI, provider);
}
function agentQuestContract(provider) {
  return new ethers.Contract(AGENTQUEST_ADDRESS, AGENTQUEST_ABI, provider);
}

/** Run `fn(provider)` against read providers in order; first success wins. */
async function withReadProvider(fn) {
  let lastError = null;
  for (const provider of readProviders) {
    try {
      return await fn(provider);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError ?? new Error("All BSC RPC endpoints failed.");
}

// ---------------------------------------------------------------------------
// Small UI helpers (all dynamic text goes through textContent, never
// innerHTML with untrusted data)
// ---------------------------------------------------------------------------

function showError(message) {
  const el = $("error-banner");
  el.textContent = message;
  el.hidden = false;
}

function clearError() {
  $("error-banner").hidden = true;
}

function setPill(el, text, kind) {
  el.textContent = text;
  el.className = `pill pill-${kind}`;
}

function shortRevert(err) {
  const msg = err?.reason || err?.shortMessage || err?.message || "Transaction failed.";
  return String(msg).slice(0, 200);
}

// ---------------------------------------------------------------------------
// Wallet connection & network
// ---------------------------------------------------------------------------

async function connectWallet() {
  if (!window.ethereum) {
    showError("No wallet found. Install MetaMask or Binance Wallet, then reload this page.");
    return;
  }
  clearError();
  try {
    walletProvider = new ethers.BrowserProvider(window.ethereum);
    const accounts = await walletProvider.send("eth_requestAccounts", []);
    if (accounts.length === 0) return;
    account = ethers.getAddress(accounts[0]);
    signer = await walletProvider.getSigner();
    const network = await walletProvider.getNetwork();
    walletChainId = Number(network.chainId);
    updateWalletUI();
    await refreshWallet();
  } catch (err) {
    showError("Could not connect to your wallet.");
  }
}

function disconnectWallet() {
  walletProvider = null;
  signer = null;
  account = null;
  walletChainId = null;
  Object.assign(wallet, {
    hasAgentId: null,
    mintedByWallet: null,
    usdtBalance: null,
    usdtAllowance: null,
    passBalance: null,
    passes: null,
    referralEarned: null,
    referralClaimable: null,
    agentQuestCount: null,
    agentQuestClaimed: null,
  });
  quote.totalUsdt = null;
  quote.totalKong = null;
  clearError();
  updateWalletUI();
  renderAgentQuest();
  renderReferral();
  renderPasses();
  updateMintUI();
}

function updateWalletUI() {
  const btn = $("connect-btn");
  const label = $("account-label");
  if (account) {
    btn.textContent = "Disconnect";
    btn.classList.remove("btn-primary");
    label.textContent = shortAddress(account);
    label.hidden = false;
  } else {
    btn.textContent = "Connect wallet";
    btn.classList.add("btn-primary");
    label.hidden = true;
  }
  updateNetworkUI();
}

function updateNetworkUI() {
  const pill = $("network-pill");
  const warning = $("network-warning");
  if (walletChainId === null) {
    pill.hidden = true;
    warning.hidden = true;
    return;
  }
  pill.hidden = false;
  if (walletChainId === CHAIN_ID) {
    pill.textContent = "BSC · Chain 56";
    pill.className = "pill pill-ok";
    warning.hidden = true;
  } else {
    pill.textContent = `Wrong network (chain ${walletChainId})`;
    pill.className = "pill pill-warn";
    warning.hidden = false;
  }
}

async function switchToBsc() {
  clearError();
  try {
    await window.ethereum.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: CHAIN_ID_HEX }],
    });
  } catch (err) {
    // 4902: chain not added to the wallet yet — ask to add it.
    if (err.code === 4902) {
      await window.ethereum.request({
        method: "wallet_addEthereumChain",
        params: [BSC_CHAIN_PARAMS],
      });
    } else {
      throw err;
    }
  }
  // The chainChanged listener refreshes state after the switch.
}

// ---------------------------------------------------------------------------
// Tier helpers (pure — the V2 curve constants)
// ---------------------------------------------------------------------------

function tierOfShare(shareNumber) {
  if (shareNumber <= TIERS[0].lastShare) return 1;
  if (shareNumber <= TIERS[1].lastShare) return 2;
  return 3;
}

function tierMeta(tier) {
  return TIERS[tier - 1];
}

/** Sold counts per tier from the total shares sold. */
function tierSoldCounts(sharesSold) {
  return TIERS.map((t) => {
    const sold = Math.min(Math.max(sharesSold - t.firstShare + 1, 0), t.lastShare - t.firstShare + 1);
    return { ...t, sold, total: t.lastShare - t.firstShare + 1 };
  });
}

// ---------------------------------------------------------------------------
// Countdown + sale phase
// ---------------------------------------------------------------------------

/** "upcoming" | "live" | "soldout" | "ended" | "finalized" */
function salePhase() {
  const now = Math.floor(Date.now() / 1000);
  if (sale.finalized) return "finalized";
  if (now < SALE_START) return "upcoming";
  if (sale.sharesSold !== null && sale.sharesSold >= MAX_SHARES) return "soldout";
  if (now >= SALE_DEADLINE) return "ended";
  return "live";
}

function fmtCountdown(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${d}d ${String(h).padStart(2, "0")}h ${String(m).padStart(2, "0")}m ${String(sec).padStart(2, "0")}s`;
}

function renderCountdown() {
  const now = Math.floor(Date.now() / 1000);
  const title = $("countdown-title");
  const timer = $("countdown-timer");
  const note = $("countdown-note");
  const phase = salePhase();
  if (phase === "upcoming") {
    title.textContent = "Sale opens in";
    timer.textContent = fmtCountdown(SALE_START - now);
    note.textContent = `Opens ${SALE_START_LABEL} · ends ${SALE_DEADLINE_LABEL}`;
  } else if (phase === "live") {
    title.textContent = "Sale live — ends in";
    timer.textContent = fmtCountdown(SALE_DEADLINE - now);
    note.textContent = `Ends ${SALE_DEADLINE_LABEL} · full raise 17,375 USDT`;
  } else if (phase === "soldout") {
    title.textContent = "Sale sold out";
    timer.textContent = "10,000 / 10,000 shares";
    note.textContent = "Finalize pending — claims open once the Safe finalizes.";
  } else if (phase === "finalized") {
    title.textContent = "Sale finalized";
    timer.textContent = "Claims are open";
    note.textContent = "Burn a Mint Pass for its KONG — see Claims & refunds below.";
  } else {
    title.textContent = "Sale ended";
    timer.textContent = `Ended ${SALE_DEADLINE_LABEL}`;
    note.textContent = "Refund window: 2–16 Jan 2027 — see Claims & refunds below.";
  }
}

// ---------------------------------------------------------------------------
// Sale state (public reads — work without a wallet)
// ---------------------------------------------------------------------------

async function refreshSaleState() {
  try {
    const c = await withReadProvider(async (p) => {
      const s = saleContract(p);
      const [sharesSold, totalRaised, saleActive, refundActive, finalized, seeded] =
        await Promise.all([
          s.sharesSold(),
          s.totalRaised(),
          s.saleActive(),
          s.refundActive(),
          s.finalized(),
          s.seeded(),
        ]);
      return { sharesSold, totalRaised, saleActive, refundActive, finalized, seeded };
    });
    Object.assign(sale, {
      sharesSold: Number(c.sharesSold),
      totalRaised: c.totalRaised,
      saleActive: c.saleActive,
      refundActive: c.refundActive,
      finalized: c.finalized,
      seeded: c.seeded,
    });

    // Price of the next share (null when sold out).
    if (sale.sharesSold < MAX_SHARES) {
      sale.currentPrice = await withReadProvider((p) =>
        saleContract(p).priceOfShare(sale.sharesSold + 1)
      );
    } else {
      sale.currentPrice = null;
    }
  } catch {
    showError("Could not reach BNB Chain to load the sale status. Check your connection — retrying automatically.");
  }
  renderSaleStatus();
  renderTierCards();
  renderCountdown();
  renderClaimState();
  await refreshQuote();
  updateMintUI();
}

function renderSaleStatus() {
  const pill = $("sale-state-pill");
  const phase = salePhase();
  if (phase === "upcoming") setPill(pill, `Opens ${SALE_START_LABEL}`, "muted");
  else if (phase === "live") setPill(pill, "Live", "ok");
  else if (phase === "soldout") setPill(pill, "Sold out — finalize pending", "warn");
  else if (phase === "finalized") setPill(pill, "Finalized — claims open", "ok");
  else setPill(pill, "Ended — refund window 2–16 Jan 2027", "warn");

  if (sale.sharesSold !== null) {
    $("shares-status").textContent = `${fmtInt(sale.sharesSold)} / ${fmtInt(MAX_SHARES)} shares`;
    $("shares-bar").style.width = `${Math.min(100, (sale.sharesSold / MAX_SHARES) * 100)}%`;
  }
  if (sale.totalRaised !== null) {
    $("raised-note").textContent = `Total raised: ${fmtUsdt(sale.totalRaised)} of 17,375 USDT`;
  }
  if (sale.sharesSold !== null) {
    if (sale.sharesSold >= MAX_SHARES) {
      $("tier-status").textContent = "Sold out";
      $("tier-note").textContent = "All 10,000 shares are sold.";
    } else {
      const nextTier = tierMeta(tierOfShare(sale.sharesSold + 1));
      $("tier-status").textContent = nextTier.name;
      $("tier-note").textContent = `Price per share: ${nextTier.priceUsdt} USDT · claims ${fmtInt(nextTier.tokensPerShare)} KONG`;
    }
  }
  const windowStatus = $("window-status");
  const windowNote = $("window-note");
  if (phase === "upcoming") {
    windowStatus.textContent = `Opens ${SALE_START_LABEL}`;
    windowNote.textContent = "Full raise: 17,375 USDT";
  } else if (phase === "live") {
    windowStatus.textContent = "Live now";
    windowNote.textContent = `Ends ${SALE_DEADLINE_LABEL} · full raise: 17,375 USDT`;
  } else if (phase === "soldout" || phase === "finalized") {
    windowStatus.textContent = phase === "finalized" ? "Finalized" : "Sold out";
    windowNote.textContent = "Full raise: 17,375 USDT";
  } else {
    windowStatus.textContent = `Ended ${SALE_DEADLINE_LABEL}`;
    windowNote.textContent = "Refund window: 2–16 Jan 2027";
  }
}

// ---------------------------------------------------------------------------
// Tier cards (display — no action attached)
// ---------------------------------------------------------------------------

function renderTierCards() {
  const list = $("tier-list");
  list.replaceChildren();
  const counts = sale.sharesSold === null
    ? TIERS.map((t) => ({ ...t, sold: null, total: t.lastShare - t.firstShare + 1 }))
    : tierSoldCounts(sale.sharesSold);

  for (const t of counts) {
    const card = document.createElement("article");
    card.className = "tier-card";
    card.style.setProperty("--tier-color", t.color);

    const img = document.createElement("img");
    img.src = t.image;
    img.alt = `Kong Mint Pass — ${t.name} artwork`;
    img.loading = "lazy";
    card.appendChild(img);

    const body = document.createElement("div");
    body.className = "tier-body";

    const title = document.createElement("h3");
    title.textContent = t.name;
    body.appendChild(title);

    const range = document.createElement("p");
    range.className = "tier-range";
    range.textContent = t.range;
    body.appendChild(range);

    const price = document.createElement("p");
    price.className = "tier-price";
    price.textContent = `${t.priceUsdt} USDT / share`;
    body.appendChild(price);

    const claim = document.createElement("p");
    claim.className = "tier-claim";
    claim.textContent = `Claims ${fmtInt(t.tokensPerShare)} KONG`;
    body.appendChild(claim);

    const referral = document.createElement("p");
    referral.className = "tier-referral";
    referral.textContent = `Referrer earns ${fmtInt(t.referralPerShare)} KONG per share`;
    body.appendChild(referral);

    const sold = document.createElement("p");
    sold.className = "tier-sold";
    if (t.sold === null) {
      sold.textContent = `${fmtInt(t.total)} shares`;
    } else if (t.sold >= t.total) {
      sold.textContent = "Sold out";
      sold.classList.add("tier-sold-out");
    } else {
      sold.textContent = `${fmtInt(t.sold)} / ${fmtInt(t.total)} sold`;
    }
    body.appendChild(sold);

    const bar = document.createElement("div");
    bar.className = "progress";
    bar.setAttribute("aria-hidden", "true");
    const fill = document.createElement("div");
    fill.className = "progress-bar tier-bar";
    fill.style.width = t.sold === null ? "0%" : `${Math.min(100, (t.sold / t.total) * 100)}%`;
    bar.appendChild(fill);
    body.appendChild(bar);

    card.appendChild(body);
    list.appendChild(card);
  }
}

// ---------------------------------------------------------------------------
// Mint box — quote, referrer check, approve, mint
// ---------------------------------------------------------------------------

/** Max shares the wallet can still buy right now (null when unknown). */
function remainingWalletCap() {
  if (wallet.mintedByWallet === null) return MAX_PER_WALLET;
  return Math.max(0, MAX_PER_WALLET - wallet.mintedByWallet);
}

function remainingShares() {
  if (sale.sharesSold === null) return MAX_SHARES;
  return Math.max(0, MAX_SHARES - sale.sharesSold);
}

/** Max shares the wallet can still buy right now (null-safe: 10 when unknown). */
function maxQty() {
  return Math.min(MAX_PER_WALLET, remainingWalletCap(), remainingShares());
}

function clampQty() {
  const max = maxQty();
  if (max <= 0) return 0;
  return Math.min(Math.max(qty, 1), max);
}

function referrerValue() {
  const raw = $("referrer-input").value.trim();
  if (raw === "") return ZERO_ADDRESS;
  if (!ethers.isAddress(raw)) return null; // invalid — blocks mint
  return ethers.getAddress(raw);
}

async function refreshQuote() {
  if (sale.sharesSold === null) {
    quote.totalUsdt = null;
    quote.totalKong = null;
    renderQuote();
    return;
  }
  const n = clampQty();
  if (n <= 0) {
    quote.totalUsdt = 0n;
    quote.totalKong = 0n;
    renderQuote();
    return;
  }
  try {
    const [totalUsdt, kongParts] = await Promise.all([
      withReadProvider((p) => saleContract(p).quote(n)),
      Promise.all(
        Array.from({ length: n }, (_, i) =>
          withReadProvider((p) => saleContract(p).tokensOfShare(sale.sharesSold + 1 + i))
        )
      ),
    ]);
    quote.totalUsdt = totalUsdt;
    quote.totalKong = kongParts.reduce((a, b) => a + b, 0n);
  } catch {
    quote.totalUsdt = null;
    quote.totalKong = null;
  }
  renderQuote();
}

function renderQuote() {
  $("quote-price").textContent =
    sale.currentPrice === null ? "—" : fmtUsdt(sale.currentPrice);
  $("quote-total").textContent =
    quote.totalUsdt === null ? "—" : fmtUsdt(quote.totalUsdt);
  $("quote-kong").textContent =
    quote.totalKong === null ? "—" : fmtKong(quote.totalKong);
  $("quote-balance").textContent =
    wallet.usdtBalance === null ? "—" : fmtUsdt(wallet.usdtBalance);
  $("quote-allowance").textContent =
    wallet.usdtAllowance === null ? "—" : fmtUsdt(wallet.usdtAllowance);
  $("qty-value").textContent = String(qty);
  const cap = remainingWalletCap();
  $("wallet-minted-note").textContent =
    wallet.mintedByWallet === null
      ? "Max 10 per wallet."
      : `You have minted ${wallet.mintedByWallet} of 10 — ${cap} left.`;
}

function updateMintUI() {
  const phase = salePhase();
  const pill = $("mint-state-pill");
  const note = $("mint-note");
  const approveBtn = $("approve-btn");
  const mintBtn = $("mint-btn");
  const qtyMinus = $("qty-minus");
  const qtyPlus = $("qty-plus");

  if (phase === "upcoming") setPill(pill, `Opens ${SALE_START_LABEL}`, "muted");
  else if (phase === "live") setPill(pill, "Live — minting open", "ok");
  else if (phase === "soldout") setPill(pill, "Sold out", "warn");
  else if (phase === "finalized") setPill(pill, "Finalized — minting closed", "ok");
  else setPill(pill, "Ended", "warn");

  const canBuy =
    phase === "live" &&
    account !== null &&
    walletChainId === CHAIN_ID &&
    wallet.hasAgentId === true &&
    quote.totalUsdt !== null &&
    quote.totalUsdt > 0n &&
    clampQty() > 0 &&
    referrerValue() !== null &&
    referrerValue() !== account &&
    !busy;

  const approved =
    wallet.usdtAllowance !== null &&
    quote.totalUsdt !== null &&
    wallet.usdtAllowance >= quote.totalUsdt;

  approveBtn.disabled = !canBuy || approved;
  mintBtn.disabled = !canBuy || !approved;
  qtyMinus.disabled = busy || qty <= 1;
  qtyPlus.disabled = busy || qty >= maxQty();

  if (!account) note.textContent = "Connect your wallet to mint.";
  else if (walletChainId !== CHAIN_ID) note.textContent = "Switch to BSC to mint.";
  else if (wallet.hasAgentId === false)
    note.textContent =
      "Minting needs a Binance Agent ID — this wallet holds none, so the sale contract would revert.";
  else if (phase === "upcoming") note.textContent = `Sale opens ${SALE_START_LABEL}.`;
  else if (phase === "soldout") note.textContent = "Sold out — no shares left.";
  else if (phase === "finalized") note.textContent = "Sale finalized — minting is closed. Claims are open below.";
  else if (phase === "ended") note.textContent = "Sale ended — see Claims & refunds below.";
  else if (remainingWalletCap() <= 0) note.textContent = "You have already minted 10 shares (wallet cap).";
  else if (referrerValue() === null) note.textContent = "Referrer address is not valid — fix it or leave it blank.";
  else if (referrerValue() === account) note.textContent = "Self-referral reverts — use another address or leave it blank.";
  else if (quote.totalUsdt !== null && wallet.usdtBalance !== null && wallet.usdtBalance < quote.totalUsdt)
    note.textContent = "Your USDT balance is below the total — top up before minting.";
  else if (!approved) note.textContent = "Approve the exact USDT total first, then mint.";
  else note.textContent = `Ready — mint ${qty} share${qty > 1 ? "s" : ""} for ${fmtUsdt(quote.totalUsdt)}.`;
}

let referrerCheckTimer = null;

async function checkReferrer() {
  const note = $("referrer-note");
  const raw = $("referrer-input").value.trim();
  if (raw === "") {
    note.textContent =
      "The referrer earns 3% of the KONG your shares claim — only if they hold at least one Mint Pass when you mint.";
    note.className = "referrer-note muted-text";
    updateMintUI();
    return;
  }
  if (!ethers.isAddress(raw)) {
    note.textContent = "Not a valid address — fix it or leave the field blank.";
    note.className = "referrer-note note-bad";
    updateMintUI();
    return;
  }
  const addr = ethers.getAddress(raw);
  if (account && addr === account) {
    note.textContent = "Self-referral reverts — use another address or leave it blank.";
    note.className = "referrer-note note-bad";
    updateMintUI();
    return;
  }
  note.textContent = "Checking whether this referrer holds a Mint Pass…";
  note.className = "referrer-note muted-text";
  try {
    const bal = await withReadProvider((p) => passContract(p).balanceOf(addr));
    if (Number(bal) > 0) {
      note.textContent = "✓ Referrer holds a Mint Pass — they earn 3% of the KONG your shares claim.";
      note.className = "referrer-note note-ok";
    } else {
      note.textContent =
        "This referrer holds no Mint Pass yet — the referral will be ignored (your mint still succeeds).";
      note.className = "referrer-note note-warn";
    }
  } catch {
    note.textContent = "Could not check the referrer — the mint will still work, but the referral may be ignored.";
    note.className = "referrer-note note-warn";
  }
  updateMintUI();
}

function setMintTxStatus(htmlParts) {
  const el = $("mint-tx-status");
  el.replaceChildren();
  for (const part of htmlParts) {
    if (typeof part === "string") {
      const p = document.createElement("p");
      p.textContent = part;
      el.appendChild(p);
    } else {
      el.appendChild(part);
    }
  }
  el.hidden = false;
}

function txLink(hash) {
  const a = document.createElement("a");
  a.href = bscscanTx(hash);
  a.target = "_blank";
  a.rel = "noopener";
  a.textContent = `Transaction ${hash}`;
  a.className = "mono";
  return a;
}

/** Pass tokenIds minted to `buyer` in this receipt (Transfer from 0x0). */
function mintedPassIds(receipt, buyer) {
  const buyerTopic = `0x000000000000000000000000${buyer.slice(2).toLowerCase()}`;
  const zeroTopic = `0x000000000000000000000000${"0".repeat(40)}`;
  const ids = [];
  for (const log of receipt.logs ?? []) {
    if (log.address.toLowerCase() !== KONG_PASS_ADDRESS.toLowerCase()) continue;
    if (log.topics[0] !== TRANSFER_TOPIC) continue;
    if (log.topics[1] !== zeroTopic) continue;
    if (log.topics[2].toLowerCase() !== buyerTopic) continue;
    ids.push(Number(BigInt(log.topics[3])));
  }
  return ids.sort((a, b) => a - b);
}

async function approveUsdt() {
  if (busy || !signer || quote.totalUsdt === null) return;
  clearError();
  busy = true;
  updateMintUI();
  setMintTxStatus([`Approving ${fmtUsdt(quote.totalUsdt)} USDT for the sale… confirm in your wallet.`]);
  try {
    const usdt = new ethers.Contract(USDT_ADDRESS, ERC20_ABI, signer);
    const tx = await usdt.approve(KONG_SALE_ADDRESS, quote.totalUsdt);
    setMintTxStatus(["Approval sent — waiting for confirmation…", txLink(tx.hash)]);
    await tx.wait();
    setMintTxStatus([`✓ Approved ${fmtUsdt(quote.totalUsdt)} USDT. You can mint now.`, txLink(tx.hash)]);
    await refreshWallet();
  } catch (err) {
    setMintTxStatus([`Approval failed: ${shortRevert(err)}`]);
  } finally {
    busy = false;
    updateMintUI();
  }
}

async function mintPasses() {
  if (busy || !signer || quote.totalUsdt === null) return;
  clearError();
  busy = true;
  updateMintUI();
  const referrer = referrerValue() ?? ZERO_ADDRESS;
  setMintTxStatus([`Minting ${qty} share${qty > 1 ? "s" : ""} for ${fmtUsdt(quote.totalUsdt)}… confirm in your wallet.`]);
  try {
    const saleWrite = new ethers.Contract(KONG_SALE_ADDRESS, KONG_SALE_ABI, signer);
    const tx = await saleWrite.mintPass(qty, referrer);
    setMintTxStatus(["Mint sent — waiting for confirmation…", txLink(tx.hash)]);
    const receipt = await tx.wait();
    const ids = mintedPassIds(receipt, account);
    const parts = [
      `✓ Minted ${ids.length > 0 ? ids.length : qty} Mint Pass${ids.length === 1 ? "" : "es"}.`,
      txLink(tx.hash),
    ];
    if (ids.length > 0) {
      const p = document.createElement("p");
      p.textContent = `Your Pass IDs: ${ids.map((id) => `#${id}`).join(", ")} — claimable for ${fmtKong(quote.totalKong ?? 0n)} once the sale finalizes.`;
      parts.push(p);
    }
    setMintTxStatus(parts);
    await refreshSaleState();
    await refreshWallet();
  } catch (err) {
    setMintTxStatus([`Mint failed: ${shortRevert(err)}`]);
  } finally {
    busy = false;
    updateMintUI();
  }
}

// ---------------------------------------------------------------------------
// Claims & refunds — owned passes
// ---------------------------------------------------------------------------

function renderClaimState() {
  const pill = $("claim-state-pill");
  if (sale.finalized) setPill(pill, "Claims open", "ok");
  else if (sale.refundActive) setPill(pill, "Refund window open", "warn");
  else if (salePhase() === "upcoming") setPill(pill, "Claims open at finalize", "muted");
  else setPill(pill, "Claims open at finalize", "muted");
}

async function scanOwnedPasses() {
  // balanceOf first (cheap); then scan ownerOf(1..sharesSold), capped.
  const bal = await withReadProvider((p) => passContract(p).balanceOf(account));
  const balance = Number(bal);
  wallet.passBalance = balance;
  if (balance === 0 || sale.sharesSold === null || sale.sharesSold === 0) {
    wallet.passes = [];
    return;
  }
  const limit = Math.min(sale.sharesSold, PASS_SCAN_CAP);
  const found = [];
  const CHUNK = 50;
  for (let start = 1; start <= limit && found.length < balance; start += CHUNK) {
    const end = Math.min(start + CHUNK - 1, limit);
    const owners = await Promise.all(
      Array.from({ length: end - start + 1 }, (_, i) =>
        withReadProvider((p) => passContract(p).ownerOf(start + i)).catch(() => null)
      )
    );
    owners.forEach((owner, i) => {
      if (owner && owner.toLowerCase() === account.toLowerCase()) {
        found.push(start + i);
      }
    });
  }
  const details = await Promise.all(
    found.map(async (tokenId) => {
      const [tier, claimable, paid] = await Promise.all([
        withReadProvider((p) => passContract(p).tierOf(tokenId)),
        withReadProvider((p) => passContract(p).claimableOf(tokenId)),
        withReadProvider((p) => saleContract(p).paidFor(tokenId)),
      ]);
      return { tokenId, tier: Number(tier), claimable, paidFor: paid };
    })
  );
  wallet.passes = details;
}

function renderPasses() {
  const status = $("passes-status");
  const list = $("pass-list");
  list.replaceChildren();
  if (!account) {
    status.textContent = "Connect your wallet to see your passes.";
    list.hidden = true;
    return;
  }
  if (wallet.passes === null) {
    status.textContent = "Loading your passes…";
    list.hidden = true;
    return;
  }
  if (wallet.passes.length === 0) {
    status.textContent =
      "You hold no Mint Passes yet. Mint above, or buy one on the marketplace — claims and refunds follow the current holder.";
    list.hidden = true;
    return;
  }
  status.textContent = `You hold ${wallet.passes.length} Mint Pass${wallet.passes.length === 1 ? "" : "es"}.`;
  list.hidden = false;
  for (const pass of wallet.passes) {
    const meta = tierMeta(pass.tier);
    const card = document.createElement("article");
    card.className = "pass-card";
    card.style.setProperty("--tier-color", meta.color);

    const img = document.createElement("img");
    img.src = meta.image;
    img.alt = `Kong Mint Pass — ${meta.name} artwork`;
    img.loading = "lazy";
    card.appendChild(img);

    const body = document.createElement("div");
    body.className = "pass-body";

    const title = document.createElement("h3");
    title.textContent = `Pass #${pass.tokenId} — ${meta.name}`;
    body.appendChild(title);

    const claimable = document.createElement("p");
    claimable.className = "pass-value";
    claimable.textContent = `Claims ${fmtKong(pass.claimable)}`;
    body.appendChild(claimable);

    const paid = document.createElement("p");
    paid.textContent = `Paid ${fmtUsdt(pass.paidFor)}`;
    body.appendChild(paid);

    const claimBtn = document.createElement("button");
    claimBtn.className = "btn btn-primary";
    claimBtn.type = "button";
    claimBtn.textContent = "Claim KONG";
    claimBtn.disabled = !sale.finalized || busy;
    claimBtn.addEventListener("click", () => claimPass(pass.tokenId, claimBtn));
    body.appendChild(claimBtn);

    const refundBtn = document.createElement("button");
    refundBtn.className = "btn";
    refundBtn.type = "button";
    refundBtn.textContent = "Refund (100% USDT)";
    refundBtn.disabled = !sale.refundActive || busy;
    refundBtn.addEventListener("click", () => refundPass(pass.tokenId, refundBtn));
    body.appendChild(refundBtn);

    card.appendChild(body);
    list.appendChild(card);
  }
}

async function claimPass(tokenId, btn) {
  if (busy || !signer) return;
  clearError();
  busy = true;
  renderPasses();
  try {
    const saleWrite = new ethers.Contract(KONG_SALE_ADDRESS, KONG_SALE_ABI, signer);
    const tx = await saleWrite.claim(tokenId);
    const receipt = await tx.wait();
    showClaimResult(`✓ Claimed Pass #${tokenId}.`, tx.hash);
    await refreshSaleState();
    await refreshWallet();
  } catch (err) {
    showError(`Claim failed: ${shortRevert(err)}`);
  } finally {
    busy = false;
    renderPasses();
  }
}

async function refundPass(tokenId, btn) {
  if (busy || !signer) return;
  clearError();
  busy = true;
  renderPasses();
  try {
    const saleWrite = new ethers.Contract(KONG_SALE_ADDRESS, KONG_SALE_ABI, signer);
    const tx = await saleWrite.refund(tokenId);
    await tx.wait();
    showClaimResult(`✓ Refunded Pass #${tokenId} (100% of the USDT paid for it).`, tx.hash);
    await refreshSaleState();
    await refreshWallet();
  } catch (err) {
    showError(`Refund failed: ${shortRevert(err)}`);
  } finally {
    busy = false;
    renderPasses();
  }
}

function showClaimResult(message, hash) {
  const el = $("mint-tx-status");
  el.replaceChildren();
  const p = document.createElement("p");
  p.textContent = message;
  el.appendChild(p);
  el.appendChild(txLink(hash));
  el.hidden = false;
}

// ---------------------------------------------------------------------------
// Referrals
// ---------------------------------------------------------------------------

function renderReferral() {
  const linkInput = $("referral-link");
  const copyBtn = $("copy-referral-link");
  const earnedEl = $("referral-earned");
  const claimBtn = $("claim-referral-btn");
  if (!account) {
    linkInput.value = "Connect your wallet to get your referral link.";
    copyBtn.disabled = true;
    earnedEl.textContent = "Connect your wallet to see your referral rewards.";
    claimBtn.disabled = true;
    return;
  }
  linkInput.value = `${window.location.origin}${window.location.pathname}?ref=${account}`;
  copyBtn.disabled = false;
  if (wallet.referralEarned === null) {
    earnedEl.textContent = "Loading your referral rewards…";
  } else if (wallet.referralEarned === 0n) {
    earnedEl.textContent = "You have earned no referral rewards yet. Share your link — you earn 3% of the KONG your referrals claim.";
  } else {
    earnedEl.textContent = sale.finalized
      ? `You earned ${fmtKong(wallet.referralEarned)} in referral rewards — claimable now.`
      : `You have earned ${fmtKong(wallet.referralEarned)} in referral rewards so far — claimable after the sale finalizes.`;
  }
  claimBtn.disabled =
    busy ||
    wallet.referralClaimable === null ||
    wallet.referralClaimable === 0n ||
    !sale.finalized;
}

async function claimReferralRewards() {
  if (busy || !signer) return;
  clearError();
  busy = true;
  renderReferral();
  try {
    const saleWrite = new ethers.Contract(KONG_SALE_ADDRESS, KONG_SALE_ABI, signer);
    const tx = await saleWrite.claimReferral();
    await tx.wait();
    showClaimResult("✓ Referral rewards claimed.", tx.hash);
    await refreshWallet();
  } catch (err) {
    showError(`Referral claim failed: ${shortRevert(err)}`);
  } finally {
    busy = false;
    renderReferral();
  }
}

async function copyReferralLink() {
  const linkInput = $("referral-link");
  try {
    await navigator.clipboard.writeText(linkInput.value);
    $("copy-referral-link").textContent = "Copied ✓";
    setTimeout(() => { $("copy-referral-link").textContent = "Copy link"; }, 2000);
  } catch {
    linkInput.select();
    document.execCommand("copy");
  }
}

// ---------------------------------------------------------------------------
// Wallet state — Agent ID gate, balances, passes, AgentQuest badges
// ---------------------------------------------------------------------------

async function refreshWallet() {
  if (!account) return;
  clearError();

  // Agent ID gate + wallet cap + USDT balance/allowance (mint box).
  try {
    const [agentIdBal, minted, usdtBal, allowance] = await Promise.all([
      withReadProvider((p) => agentIdContract(p).balanceOf(account)),
      withReadProvider((p) => saleContract(p).mintedByWallet(account)),
      withReadProvider((p) => usdtContract(p).balanceOf(account)),
      withReadProvider((p) => usdtContract(p).allowance(account, KONG_SALE_ADDRESS)),
    ]);
    wallet.hasAgentId = Number(agentIdBal) > 0;
    wallet.mintedByWallet = Number(minted);
    wallet.usdtBalance = usdtBal;
    wallet.usdtAllowance = allowance;
  } catch {
    wallet.hasAgentId = null;
    wallet.mintedByWallet = null;
    wallet.usdtBalance = null;
    wallet.usdtAllowance = null;
  }

  // Referral rewards.
  try {
    const [earned, claimable] = await Promise.all([
      withReadProvider((p) => saleContract(p).referralEarned(account)),
      withReadProvider((p) => saleContract(p).referralClaimable(account)),
    ]);
    wallet.referralEarned = earned;
    wallet.referralClaimable = claimable;
  } catch {
    wallet.referralEarned = null;
    wallet.referralClaimable = null;
  }

  // Owned passes (claim / refund).
  try {
    await scanOwnedPasses();
  } catch {
    wallet.passes = null;
  }

  // AgentQuest badges.
  try {
    const [count, ...claimedFlags] = await Promise.all([
      withReadProvider((p) => agentQuestContract(p).balanceOf(account)),
      ...AGENTQUEST_QUESTS.map((q) =>
        withReadProvider((p) => agentQuestContract(p).claimed(q.quest, account))
      ),
    ]);
    wallet.agentQuestCount = Number(count);
    wallet.agentQuestClaimed = claimedFlags.map(Boolean);
  } catch {
    wallet.agentQuestCount = null;
    wallet.agentQuestClaimed = null;
  }

  qty = clampQty() > 0 ? Math.min(qty, clampQty()) : qty;
  renderQuote();
  renderAgentQuest();
  renderReferral();
  renderPasses();
  updateMintUI();
}

function renderAgentQuest() {
  const pill = $("agentquest-pill");
  const status = $("agentquest-status");
  const list = $("agentquest-quests");
  if (!account) {
    setPill(pill, "Connect your wallet to check your badges.", "muted");
    status.textContent = "Connect your wallet to see your badges.";
    list.hidden = true;
    list.innerHTML = "";
    return;
  }
  if (wallet.agentQuestCount === null) {
    setPill(pill, "Badge status unknown — RPC unreachable.", "warn");
    status.textContent = "Could not read your AgentQuest badges from BNB Chain.";
    list.hidden = true;
    list.innerHTML = "";
    return;
  }
  const count = wallet.agentQuestCount;
  if (count === 0) {
    setPill(pill, "0 of 4 badges", "warn");
    status.textContent =
      "You hold no AgentQuest badges yet — claim them free (gas only) to qualify for the post-graduation distributions.";
  } else {
    setPill(pill, `✓ ${count} of 4 badges`, "ok");
    status.textContent =
      count === 4
        ? "You hold all 4 AgentQuest badges — maximum share of the 10M KONG holder airdrop."
        : `You hold ${count} of 4 AgentQuest badges. Claim the rest to grow your share of the post-graduation distributions.`;
  }
  list.innerHTML = "";
  AGENTQUEST_QUESTS.forEach((q, i) => {
    const li = document.createElement("li");
    const done = wallet.agentQuestClaimed ? wallet.agentQuestClaimed[i] : false;
    li.className = done ? "quest-done" : "quest-todo";
    li.textContent = `${done ? "✓" : "○"} ${q.name}`;
    list.appendChild(li);
  });
  list.hidden = false;
}

// ---------------------------------------------------------------------------
// Static content + init
// ---------------------------------------------------------------------------

function renderFooterLinks() {
  const links = [
    ["footer-sale", KONG_SALE_ADDRESS],
    ["footer-token", KONG_TOKEN_ADDRESS],
    ["footer-pass", KONG_PASS_ADDRESS],
    ["footer-distributor", KONG_DISTRIBUTOR_ADDRESS],
    ["footer-safe", SAFE_ADDRESS],
    ["footer-usdt", USDT_ADDRESS],
    ["footer-agent-id", AGENT_ID_ADDRESS],
  ];
  for (const [id, addr] of links) {
    const el = $(id);
    el.textContent = addr;
    el.href = bscscanAddress(addr);
  }
}

function wireWalletEvents() {
  if (!window.ethereum || typeof window.ethereum.on !== "function") return;
  window.ethereum.on("accountsChanged", (accounts) => {
    if (!accounts || accounts.length === 0) {
      disconnectWallet();
      return;
    }
    account = ethers.getAddress(accounts[0]);
    updateWalletUI();
    refreshWallet();
  });
  window.ethereum.on("chainChanged", async () => {
    // Recreate the provider: ethers caches the network on the old one.
    walletProvider = new ethers.BrowserProvider(window.ethereum);
    signer = await walletProvider.getSigner();
    const network = await walletProvider.getNetwork();
    walletChainId = Number(network.chainId);
    updateNetworkUI();
    await refreshWallet();
    updateMintUI();
  });
}

function prefillReferrerFromUrl() {
  const ref = new URLSearchParams(window.location.search).get("ref");
  if (ref && ethers.isAddress(ref)) {
    $("referrer-input").value = ethers.getAddress(ref);
    checkReferrer();
  }
}

async function init() {
  renderFooterLinks();
  renderTierCards();
  renderSaleStatus();
  renderCountdown();
  renderAgentQuest();
  renderReferral();
  renderPasses();
  renderQuote();
  updateMintUI();

  $("connect-btn").addEventListener("click", () => {
    if (account) disconnectWallet();
    else connectWallet();
  });
  $("switch-network-btn").addEventListener("click", async () => {
    try {
      await switchToBsc();
    } catch (err) {
      showError("Could not switch networks.");
    }
  });
  $("qty-minus").addEventListener("click", async () => {
    qty = Math.max(1, qty - 1);
    await refreshQuote();
    updateMintUI();
  });
  $("qty-plus").addEventListener("click", async () => {
    qty = Math.min(maxQty(), qty + 1);
    await refreshQuote();
    updateMintUI();
  });
  $("referrer-input").addEventListener("input", () => {
    clearTimeout(referrerCheckTimer);
    referrerCheckTimer = setTimeout(checkReferrer, 400);
    updateMintUI();
  });
  $("approve-btn").addEventListener("click", approveUsdt);
  $("mint-btn").addEventListener("click", mintPasses);
  $("copy-referral-link").addEventListener("click", copyReferralLink);
  $("claim-referral-btn").addEventListener("click", claimReferralRewards);

  prefillReferrerFromUrl();
  wireWalletEvents();

  // Countdown ticks every second; sale state polls from the chain.
  setInterval(() => {
    renderCountdown();
    updateMintUI();
  }, 1000);

  // Load the public sale state first (works without a wallet), then poll.
  await refreshSaleState();
  setInterval(refreshSaleState, SALE_POLL_MS);

  // Silent reconnect if the wallet is already authorized (no prompt).
  if (window.ethereum) {
    try {
      const accounts = await window.ethereum.request({ method: "eth_accounts" });
      if (accounts && accounts.length > 0) {
        walletProvider = new ethers.BrowserProvider(window.ethereum);
        account = ethers.getAddress(accounts[0]);
        signer = await walletProvider.getSigner();
        const network = await walletProvider.getNetwork();
        walletChainId = Number(network.chainId);
        updateWalletUI();
        await refreshWallet();
      }
    } catch {
      // Stay disconnected; the user can connect manually.
    }
  }
}

init();
