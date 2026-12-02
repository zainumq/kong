// Kong sale-page frontend configuration — KONG V2 (deployed 2 Dec 2026).
//
// All addresses are the DEPLOYED V2 contracts on BNB Smart Chain mainnet
// (deployed 2 Dec 2026 via Remix from freeze v2.3.8; source verified
// exact_match on BscScan + Sourcify for all 7 contracts: token, sale,
// pass, 3 vestings, distributor). The V1 sale (30 Nov 2026) is deprecated
// and is NOT referenced anywhere in this file anymore.
//
// Sale mechanics (verified on-chain, KongSaleV2.sol):
// - 10,000 shares, max 10 per wallet (cumulative, mintedByWallet).
// - Minting REQUIRES a Binance Agent ID (agentId.balanceOf > 0).
// - mintPass(amount, referrer): buyer approves USDT to the sale first
//   (BSC USDT has 18 decimals; approve the exact quote() total).
// - Referrer or address(0) for none; self-referral reverts; a referrer
//   holding no pass at mint time is silently ignored (mint succeeds).
// - claim(tokenId) burns the pass for its KONG — open at finalize, NOT
//   gated on the pool. refund(tokenId) burns the pass for a 100% refund
//   of the USDT paid — only while refundActive() (1–15 Jan 2027, sale
//   not finalized). claimReferral() pays accrued referral rewards after
//   finalize. finalize + seed are Safe 3-of-5 only.
//
// This config is shared with docs/market/ (KongMarket page), which imports
// KONG_SALE_ADDRESS, KONG_PASS_ADDRESS, USDT_ADDRESS, TIERS,
// KONG_SALE_ABI, ERC20_ABI, PASS_SCAN_CAP and the chain/RPC constants.
// Keep those exports (names and shapes) stable.

export const KONG_TOKEN_ADDRESS = "0xD911B9e72d796A3e6f332A500b0BCAd61a00276a";
export const KONG_SALE_ADDRESS = "0x983840485024573D75F237BBb1c1721a7D908D01";
export const KONG_PASS_ADDRESS = "0x868CaAB92C3d8AFABc5142ba06DC23906c809886";
export const KONG_DISTRIBUTOR_ADDRESS = "0x9bd2F0544865CF9Bb024a1A7f8672B8f3F93d6d4";
export const SAFE_ADDRESS = "0xE93626508366eAa1B6bfA0a9Ce2fCCa0837C22c2";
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

// ---- Sale window (V2, immutable in KongSaleV2.sol) ----
// saleStart = 2 Dec 2026 17:00 UTC; saleDeadline = saleStart + 30 days;
// refundDeadline = saleDeadline + 14 days.
export const SALE_START = 1796230800;
export const SALE_DEADLINE = 1798822800;
export const REFUND_DEADLINE = 1800032400;
export const SALE_START_LABEL = "2 Dec 2026 17:00 UTC";
export const SALE_DEADLINE_LABEL = "1 Jan 2027 17:00 UTC";
export const REFUND_WINDOW_LABEL = "1–15 Jan 2027";

// Curve constants — immutable in KongSaleV2.sol, mirrored here so the page
// can render tiers and the mint quote without extra RPC calls. Display
// values (priceUsdt / tokensPerShare / referralPerShare) are in whole
// USDT / KONG (not raw units); USDT has 18 decimals on BSC.
export const MAX_SHARES = 10_000;
export const MAX_PER_WALLET = 10;
export const FULL_RAISE_USDT = 17_375;

export const TIERS = [
  {
    tier: 1,
    name: "Tier 1 — Gold",
    range: "Shares 1–1,000",
    firstShare: 1,
    lastShare: 1000,
    priceUsdt: "1",
    tokensPerShare: 60_000,
    referralPerShare: 1_800,
    image: "https://zainumq.github.io/kong/kong-pass-tier1.gif",
    color: "#d4af37",
  },
  {
    tier: 2,
    name: "Tier 2 — Silver",
    range: "Shares 1,001–7,500",
    firstShare: 1001,
    lastShare: 7500,
    priceUsdt: "1.75",
    tokensPerShare: 50_000,
    referralPerShare: 1_500,
    image: "https://zainumq.github.io/kong/kong-pass-tier2.gif",
    color: "#9fb3c8",
  },
  {
    tier: 3,
    name: "Tier 3 — Bronze",
    range: "Shares 7,501–10,000",
    firstShare: 7501,
    lastShare: 10_000,
    priceUsdt: "2",
    tokensPerShare: 40_000,
    referralPerShare: 1_200,
    image: "https://zainumq.github.io/kong/kong-pass-tier3.gif",
    color: "#cd7f32",
  },
];

// KongSaleV2 ABI — views + the writes this page offers (mint / claim /
// refund / referral claim). Signatures verified against src/KongSaleV2.sol
// (freeze v2.3.8). priceOfShare / tokensOfShare / tierOfShare are pure;
// quote() sums the per-share prices of the next `amount` shares.
export const KONG_SALE_ABI = [
  // Sale state views
  "function sharesSold() view returns (uint256)",
  "function totalRaised() view returns (uint256)",
  "function saleStart() view returns (uint256)",
  "function saleDeadline() view returns (uint256)",
  "function refundDeadline() view returns (uint256)",
  "function saleActive() view returns (bool)",
  "function refundActive() view returns (bool)",
  "function finalized() view returns (bool)",
  "function seeded() view returns (bool)",
  "function graduated() view returns (bool)",
  "function finalizedAt() view returns (uint256)",
  "function mintedByWallet(address wallet) view returns (uint256)",
  "function paidFor(uint256 tokenId) view returns (uint256)",
  "function referralEarned(address referrer) view returns (uint256)",
  "function referralClaimable(address referrer) view returns (uint256)",
  "function liquidityUsdt() view returns (uint256)",
  // Per-share pricing (pure)
  "function priceOfShare(uint256 shareNumber) view returns (uint256)",
  "function tierOfShare(uint256 shareNumber) view returns (uint8)",
  "function tokensOfShare(uint256 shareNumber) view returns (uint256)",
  "function referralOfShare(uint256 shareNumber) view returns (uint256)",
  "function quote(uint256 amount) view returns (uint256 total)",
  // Constants
  "function MAX_SHARES() view returns (uint256)",
  "function MAX_PER_WALLET() view returns (uint256)",
  // Wiring (immutables)
  "function kong() view returns (address)",
  "function usdt() view returns (address)",
  "function agentId() view returns (address)",
  "function safe() view returns (address)",
  "function treasury() view returns (address)",
  "function team() view returns (address)",
  "function community() view returns (address)",
  "function pass() view returns (address)",
  "function treasuryVesting() view returns (address)",
  "function teamVesting() view returns (address)",
  "function communityVesting() view returns (address)",
  // Writes
  "function mintPass(uint256 amount, address referrer)",
  "function claim(uint256 tokenId)",
  "function claimMany(uint256[] tokenIds)",
  "function claimReferral()",
  "function refund(uint256 tokenId)",
  "function refundMany(uint256[] tokenIds)",
  // Events
  "event PassMinted(address indexed buyer, uint256 indexed tokenId, uint8 tier, uint256 price)",
];

// KongMintPass ABI — the views this page uses (owned-pass scan, claim
// amounts, tier art). The pass has no token enumeration, so owned passes
// are found by scanning ownerOf(1..sharesSold), capped by PASS_SCAN_CAP.
// tokenId == share number (mint() returns nextTokenId, starting at 1).
export const KONG_PASS_ABI = [
  "function balanceOf(address owner) view returns (uint256)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function tokenURI(uint256 tokenId) view returns (string)",
  "function tierOf(uint256 tokenId) view returns (uint8)",
  "function tierImageURI(uint8 tier) view returns (string)",
  "function claimableOf(uint256 tokenId) view returns (uint256)",
  "function nextTokenId() view returns (uint256)",
  "function sale() view returns (address)",
  "function MAX_SUPPLY() view returns (uint256)",
  "function ROYALTY_BPS() view returns (uint256)",
  "function royaltyInfo(uint256 tokenId, uint256 salePrice) view returns (address receiver, uint256 royaltyAmount)",
  "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)",
];

export const ERC20_ABI = [
  "function balanceOf(address owner) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
];

// The pass contract has no token enumeration, so the page finds a wallet's
// passes by scanning ownerOf(1..sharesSold), capped here.
export const PASS_SCAN_CAP = 3000;

// Agent ID registry ABI — balanceOf only (totalSupply() reverts).
export const AGENT_ID_ABI = [
  "function balanceOf(address owner) view returns (uint256)",
];

// AgentQuest — the free soulbound badge collection for Agent ID holders
// (kingkoung.ai's Binance Agent ID Hackathon entry). Badge holders get
// post-graduation Merkle-claim benefits in KONG V2 (see the AgentQuest
// section of index.html): a 10M KONG holder airdrop, a +20% bonus on
// claimed KONG, and a 5M KONG streak pool. There is NO early access and
// NO sale-time discount in V2 — the sale opens for everyone at the same
// time. Contract: 0x26ad277193ff31bd086a47bf7b1d25a93573c989 (BSC, verified).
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

// How often the sale status panel refreshes from the chain (ms).
export const SALE_POLL_MS = 30_000;
