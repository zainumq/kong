// $KONG sale page — READ-ONLY archive frontend (vanilla JS + ethers.js v6).
//
// SALE DEPRECATED — 30 Nov 2026, founder decision (KONG V2).
// The v1 sale contract (KongSale 0x2F3728…) is deprecated: a security finding
// in graduate() means the 1 Dec 2026 launch is cancelled. This page performs
// NO writes of any kind: no approve, no mint, no graduate, no claim, no
// refund, no referral claim. It only reads public on-chain state (shares
// sold / total raised, for the archive display) and the connected wallet's
// AgentQuest badge balance. The wallet Connect button exists solely for
// that badge check. The old contract has no owner/pause, so this stop is
// operational (UI + announcement), not on-chain — do not interact with
// the deprecated contract directly either.
//
// The KONG_SALE_ABI in config.js intentionally contains VIEW functions
// only, so this frontend cannot construct a V1 write even by accident.

import { ethers } from "https://cdn.jsdelivr.net/npm/ethers@6.13.5/+esm";
import {
  KONG_TOKEN_ADDRESS,
  KONG_SALE_ADDRESS,
  KONG_PASS_ADDRESS,
  USDT_ADDRESS,
  AGENT_ID_ADDRESS,
  CHAIN_ID,
  CHAIN_ID_HEX,
  BSC_CHAIN_PARAMS,
  RPC_URLS,
  BSCSCAN_BASE,
  MAX_SHARES,
  TIERS,
  KONG_SALE_ABI,
  AGENTQUEST_ADDRESS,
  AGENTQUEST_ABI,
  AGENTQUEST_QUESTS,
  SALE_POLL_MS,
} from "./config.js";

const $ = (id) => document.getElementById(id);

// The v1 sale is deprecated — the page is a historical archive.
const SALE_DEPRECATED = true;
const shortAddress = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const bscscanAddress = (addr) => `${BSCSCAN_BASE}/address/${addr}`;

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

// Live sale state, refreshed from the chain every SALE_POLL_MS.
// Read-only archive display: shares sold and total raised of the
// deprecated contract (expected: 0 shares, 0 raised — the sale never ran).
const sale = {
  sharesSold: null,
  totalRaised: null,
  currentPrice: null, // USDT for the next share under the V1 plan, or null
};

// Live per-wallet state (AgentQuest badges only — no sale state).
const wallet = {
  agentQuestCount: null, // AgentQuest badges held (0-4), null when unknown
  agentQuestClaimed: null, // [bool x4] per-quest claimed flags
};

// Read-only providers, tried in order until one answers.
const readProviders = RPC_URLS.map((url) => new ethers.JsonRpcProvider(url, CHAIN_ID));

function saleContract(provider) {
  return new ethers.Contract(KONG_SALE_ADDRESS, KONG_SALE_ABI, provider);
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

// ---------------------------------------------------------------------------
// Wallet connection & network (read-only: only the AgentQuest badge check)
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
    agentQuestCount: null,
    agentQuestClaimed: null,
  });
  clearError();
  updateWalletUI();
  renderAgentQuest();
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
// Tier helpers (pure — the V1 curve constants, shown as archive)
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
// Sale state (public reads — work without a wallet)
// ---------------------------------------------------------------------------

async function refreshSaleState() {
  try {
    const c = await withReadProvider(async (p) => {
      const s = saleContract(p);
      const [sharesSold, totalRaised] = await Promise.all([
        s.sharesSold(),
        s.totalRaised(),
      ]);
      return { sharesSold, totalRaised };
    });
    Object.assign(sale, {
      sharesSold: Number(c.sharesSold),
      totalRaised: c.totalRaised,
    });

    // V1 plan price for the next share (null when sold out) — display only.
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
}

/** The v1 sale has exactly one phase now: deprecated. */
function salePhase() {
  return "deprecated";
}

function renderSaleStatus() {
  const pill = $("sale-state-pill");
  setPill(pill, "Deprecated — postponed", "bad");

  if (sale.sharesSold !== null) {
    $("shares-status").textContent = `${fmtInt(sale.sharesSold)} / ${fmtInt(MAX_SHARES)} shares`;
    $("shares-bar").style.width = `${Math.min(100, (sale.sharesSold / MAX_SHARES) * 100)}%`;
  }
  if (sale.totalRaised !== null) {
    $("raised-note").textContent = `Total raised: ${fmtUsdt(sale.totalRaised)} — the V1 sale never ran, so no funds were collected.`;
  }
  if (sale.sharesSold !== null) {
    if (sale.sharesSold >= MAX_SHARES) {
      $("tier-status").textContent = "Sold out";
      $("tier-note").textContent = "All 10,000 shares are sold (V1 plan, archived).";
    } else {
      const nextTier = tierMeta(tierOfShare(sale.sharesSold + 1));
      $("tier-status").textContent = nextTier.name;
      $("tier-note").textContent = `V1 plan price: ${nextTier.priceUsdt} USDT per share · claims ${fmtInt(nextTier.tokensPerShare)} KONG — not purchasable.`;
    }
  }
}

// ---------------------------------------------------------------------------
// Tier cards (archive display — no action attached)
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
    price.textContent = `${t.priceUsdt} USDT / share (V1 plan — archived)`;
    body.appendChild(price);

    const claim = document.createElement("p");
    claim.className = "tier-claim";
    claim.textContent = `Would have claimed ${fmtInt(t.tokensPerShare)} KONG`;
    body.appendChild(claim);

    const referral = document.createElement("p");
    referral.className = "tier-referral";
    referral.textContent = `Referrer would have earned ${fmtInt(t.referralPerShare)} KONG per share`;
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
// Wallet state — AgentQuest badges only
// ---------------------------------------------------------------------------

async function refreshWallet() {
  if (!account) return;
  clearError();

  // AgentQuest badges (airdrop + buyer bonus eligibility under the
  // cancelled V1 plan; the same economics are intended for KONG V2).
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
  renderAgentQuest();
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
      "You hold no AgentQuest badges yet — claim them free (gas only) to be ready for KONG V2.";
  } else {
    setPill(pill, `✓ ${count} of 4 badges`, "ok");
    status.textContent =
      count === 4
        ? "You hold all 4 AgentQuest badges — maximum airdrop share under the V1 plan, and the +20% buyer bonus was planned for V1 buyers."
        : `You hold ${count} of 4 AgentQuest badges. Claim the rest to grow your share of any future holder distribution.`;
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
  });
}

async function init() {
  renderFooterLinks();
  renderTierCards();
  renderSaleStatus();
  renderAgentQuest();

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

  wireWalletEvents();

  // Load the public sale state first (works without a wallet), then poll.
  // Read-only: shares sold / total raised of the deprecated contract.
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
