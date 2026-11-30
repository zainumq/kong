// Kong sale-page frontend configuration — V1 DEPRECATED (30 Nov 2026).
//
// All addresses are the DEPLOYED v3 contracts on BNB Smart Chain mainnet
// (deployed 19 Nov 2026 via Remix; source verified on BscScan + Sourcify).
// The v1 sale is CANCELLED: the 1 Dec 2026 launch never happened, no shares
// were sold, no funds were collected. This config intentionally exposes
// VIEW functions only (KONG_SALE_ABI) — the frontend cannot construct a
// mint / approve / graduate / claim / refund call from it. Do not re-add
// write entries without a founder decision.
//
// v3 fixes the v2 USDT decimals bug: BSC USDT (0x55d398…) has 18 decimals
// (verified on-chain 19 Nov 2026), and the v3 sale prices shares at
// 1e18 / 1.5e18 / 2e18 raw units = 1 / 1.5 / 2 USDT (verified on-chain:
// TIER1_PRICE() = 1e18, quote(1) = 1e18). The v2 contracts are abandoned
// and must never be pointed at again (old token 0x6D877542…,
// old sale 0x7255d2Cd…).

export const KONG_TOKEN_ADDRESS = "0x410eAA536d701c5096619be8cBB6D46643796ee4";
export const KONG_SALE_ADDRESS = "0x2F3728AABD454530302B9d2B66e9986f3ac1A3e3";
export const KONG_PASS_ADDRESS = "0x615AAaFF423f1005B7bF51e3dEC6BbF5958Af89B";
export const USDT_ADDRESS = "0x55d398326f99059fF775485246999027B3197955";

// Canonical SPACE ID Agent ID registry on BNB Chain. Never changes.
// Note: it does NOT implement totalSupply() (the call reverts) — never
// call it; eligibility is balanceOf(address) > 0.
export const AGENT_ID_ADDRESS = "0x60b9262456de011f7d15a54cdd8c48baaa8b022f";

// BNB Smart Chain mainnet.
export const CHAIN_ID = 56;
export const CHAIN_ID_HEX = "0x38";
export const CHAIN_NAME = "BNB Smart Chain";

// Parameters used when prompting the wallet to add BSC (error 4902).
export const BSC_CHAIN_PARAMS = {
  chainId: CHAIN_ID_HEX,
  chainName: CHAIN_NAME,
  nativeCurrency: { name: "BNB", symbol: "BNB", decimals: 18 },
  rpcUrls: ["https://bsc-dataseed.bnbchain.org"],
  blockExplorerUrls: ["https://bscscan.com"],
};

// Public read-only BSC RPC endpoints, tried in order until one answers.
// All reads go through these (never through the user's wallet provider),
// so the sale status loads even before a wallet is connected.
export const RPC_URLS = [
  "https://bsc-dataseed.bnbchain.org",
  "https://bsc-dataseed1.bnbchain.org",
  "https://bsc-dataseed2.bnbchain.org",
  "https://bsc-dataseed3.bnbchain.org",
  "https://bsc-dataseed4.bnbchain.org",
  "https://bsc.publicnode.com",
  "https://bsc.meowrpc.com",
];

export const BSCSCAN_BASE = "https://bscscan.com";
export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

// NOTE (30 Nov 2026, Task 1): the three exports below are used ONLY by
// docs/market/ (KongMarket page) — the sale page (app.js) does not import
// them anymore. ERC20_ABI keeps `approve` because the MARKET's buy flow
// (a different, never-deployed contract) approves USDT to KongMarket, not
// to the deprecated V1 sale. Do not use them to re-add a V1 sale path.
export const ERC20_ABI = [
  "function balanceOf(address owner) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
];

// The pass contract has no token enumeration, so the market page finds a
// wallet's passes by scanning ownerOf(1..sharesSold), capped here.
export const PASS_SCAN_CAP = 3000;

// The V1 sale was scheduled for 1 December 2026, 00:00 WIB and CANCELLED
// on 30 November 2026. SALE_START / SALE_START_LABEL were removed with
// the countdown on 30 Nov 2026 (Task 1, Founder Directive #1) — no date
// is shown anywhere on this page anymore.

// Curve constants — immutable in KongSale.sol, mirrored here so the page
// can show the cancelled V1 plan without extra RPC calls. Display only:
// no shares can be bought at these prices anymore.
export const MAX_SHARES = 10_000;

// Tier metadata. priceUsdt / tokensPerShare / referralPerShare are DISPLAY
// values in whole USDT / KONG (not raw units). Ranges and artwork match
// KongSale.sol exactly, and the prices match the deployed v3 contract
// (TIER1_PRICE = 1e18 = 1 USDT at 18 decimals, verified on-chain).
export const TIERS = [
  {
    tier: 1,
    name: "Tier 1 — Gold",
    range: "Shares 1–2,500",
    firstShare: 1,
    lastShare: 2500,
    priceUsdt: "1",
    tokensPerShare: 60_000,
    referralPerShare: 1_800,
    image: "https://zainumq.github.io/kong/kong-pass-tier1.jpg",
    color: "#d4af37",
  },
  {
    tier: 2,
    name: "Tier 2 — Silver",
    range: "Shares 2,501–6,000",
    firstShare: 2501,
    lastShare: 6000,
    priceUsdt: "1.5",
    tokensPerShare: 50_000,
    referralPerShare: 1_500,
    image: "https://zainumq.github.io/kong/kong-pass-tier2.jpg",
    color: "#9fb3c8",
  },
  {
    tier: 3,
    name: "Tier 3 — Bronze",
    range: "Shares 6,001–10,000",
    firstShare: 6001,
    lastShare: 10_000,
    priceUsdt: "2",
    tokensPerShare: 40_000,
    referralPerShare: 1_200,
    image: "https://zainumq.github.io/kong/kong-pass-tier3.jpg",
    color: "#cd7f32",
  },
];

// Minimal KongSale ABI — VIEW functions only (read-only archive page).
// The write functions (mintPass, graduate, claim, claimMany,
// claimReferral, refund, refundMany) and the PassMinted event were REMOVED
// on 30 Nov 2026 (Task 1, Founder Directive #1) so this frontend cannot
// construct a V1 write. Signatures verified against src/KongSale.sol
// (v3, with referral).
export const KONG_SALE_ABI = [
  // Sale state views (archive display only)
  "function sharesSold() view returns (uint256)",
  "function totalRaised() view returns (uint256)",
  "function priceOfShare(uint256 shareNumber) view returns (uint256)",
];
// KONG_PASS_ABI removed 30 Nov 2026 (Task 1): no pass reads/writes remain on this page.
// ERC20_ABI removed 30 Nov 2026 (Task 1): no USDT/KONG balance or approve reads remain on this page.
// AGENT_ID_ABI removed 30 Nov 2026 (Task 1): the Agent ID check left with the mint section. AGENT_ID_ADDRESS is kept for the footer link only.
// AgentQuest — the free soulbound badge collection for Agent ID holders
// (kingkoung.ai's Binance Agent ID Hackathon entry). Badge holders get
// three benefits in the $KONG sale (see docs/agentquest-kong-benefit-plan.md):
// a 10M KONG holder airdrop, a +20% buyer bonus, and 48h early access.
// Contract: 0x26ad277193ff31bd086a47bf7b1d25a93573c989 (BSC, verified).
export const AGENTQUEST_ADDRESS = "0x26ad277193ff31bd086a47bf7b1d25a93573c989";
export const AGENTQUEST_URL = "https://zainumq.github.io/agentquest";

// Minimal AgentQuest ABI — only the views this page uses.
// balanceOf(wallet) = number of badges held (0-4, one per quest);
// claimed(q, wallet) reports each quest individually. Signatures verified
// against the deployed contract. NOTE: heldCount() is NOT the badge
// count — it counts curated collections held (0-30, the Collector quest
// metric), so this page deliberately does not use it.
export const AGENTQUEST_ABI = [
  "function balanceOf(address owner) view returns (uint256)",
  "function claimed(uint8 quest, address wallet) view returns (bool)",
];

// The four AgentQuest quests, in contract order.
export const AGENTQUEST_QUESTS = [
  { quest: 0, name: "Agent ID Holder" },
  { quest: 1, name: "Collector I" },
  { quest: 2, name: "Collector II" },
  { quest: 3, name: "Collector III" },
];

// PASS_SCAN_CAP removed 30 Nov 2026 (Task 1): the ownerOf pass scan left with the claim/refund sections.
// How often the sale status panel refreshes from the chain (ms).
export const SALE_POLL_MS = 30_000;
