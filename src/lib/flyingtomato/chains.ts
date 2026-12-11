export type ChainId =
  | "btc"
  | "sol"
  | "eth"
  | "bnb"
  | "pol"
  | "arb"
  | "op"
  | "base"
  | "avax"
  | "gno"
  | "linea"
  | "scroll"
  | "cro"
  | "opbnb"
  | "frax"
  | "metis"
  | "sonic"
  | "uni"
  | "mantle"
  | "taiko"
  | "kava"
  | "sys"
  | "pulse"
  | "nova"
  | "chz"
  | "haqq"
  | "glmr"
  | "celo";

export type ChainInfo = {
  id: ChainId;
  name: string;
  kind: "btc" | "evm" | "sol";
  path: (account: number) => string;
  endpoint: string;
  endpoints: string[];
  chainId?: number;
  router?: string;
  routerName?: string;
};

function evm(
  id: ChainId,
  name: string,
  chainId: number,
  endpoints: string[],
  router?: string,
  routerName?: string,
): ChainInfo {
  return {
    id,
    name,
    kind: "evm",
    chainId,
    path: (account) => `hmac-sha512/${chainId}/${account}`,
    endpoint: endpoints[0],
    endpoints,
    router,
    routerName,
  };
}

export const CHAINS: ChainInfo[] = [
  {
    id: "btc",
    name: "Bitcoin",
    kind: "btc",
    path: (account) => `hmac-sha512/btc/${account}`,
    endpoint: "https://blockstream.info/api",
    endpoints: ["https://blockstream.info/api", "https://mempool.space/api"],
  },
  {
    id: "sol",
    name: "Solana",
    kind: "sol",
    path: (account) => `hmac-sha512/sol/${account}`,
    endpoint: "https://api.mainnet-beta.solana.com",
    endpoints: ["https://api.mainnet-beta.solana.com", "https://solana-rpc.publicnode.com"],
    routerName: "Jupiter quote API",
  },
  evm("eth", "Ethereum", 1, ["https://ethereum-rpc.publicnode.com", "https://ethereum.publicnode.com", "https://eth.drpc.org"], "0x23617e59A5925b2A4Bf75d73ff6711cD0b29De85", "Uniswap Universal Router 2.1.2"),
  evm("bnb", "BNB Smart Chain", 56, ["https://bsc-dataseed.bnbchain.org", "https://bsc-dataseed1.bnbchain.org", "https://bsc-rpc.publicnode.com"], "0x13f4EA83D0bd40E75C8222255bc855a974568Dd4", "PancakeSwap Smart Router"),
  evm("pol", "Polygon", 137, ["https://polygon-bor-rpc.publicnode.com", "https://polygon.drpc.org"]),
  evm("arb", "Arbitrum One", 42161, ["https://arbitrum-one-rpc.publicnode.com", "https://arbitrum-one.publicnode.com", "https://arb1.arbitrum.io/rpc"]),
  evm("op", "OP Mainnet", 10, ["https://optimism-rpc.publicnode.com", "https://optimism.publicnode.com", "https://mainnet.optimism.io"]),
  evm("base", "Base", 8453, ["https://base-rpc.publicnode.com", "https://mainnet.base.org"]),
  evm("avax", "Avalanche C-Chain", 43114, ["https://avalanche-c-chain-rpc.publicnode.com", "https://api.avax.network/ext/bc/C/rpc"]),
  evm("gno", "Gnosis", 100, ["https://gnosis-rpc.publicnode.com", "https://rpc.gnosischain.com"]),
  evm("linea", "Linea", 59144, ["https://linea-rpc.publicnode.com", "https://rpc.linea.build"]),
  evm("scroll", "Scroll", 534352, ["https://scroll-rpc.publicnode.com", "https://rpc.scroll.io"]),
  evm("cro", "Cronos", 25, ["https://cronos-evm-rpc.publicnode.com", "https://evm.cronos.org"]),
  evm("opbnb", "opBNB", 204, ["https://opbnb-rpc.publicnode.com", "https://opbnb-mainnet-rpc.bnbchain.org"]),
  evm("frax", "Fraxtal", 252, ["https://fraxtal-rpc.publicnode.com", "https://rpc.frax.com"]),
  evm("metis", "Metis", 1088, ["https://metis-rpc.publicnode.com", "https://andromeda.metis.io/?owner=1088"]),
  evm("sonic", "Sonic", 146, ["https://sonic-rpc.publicnode.com", "https://rpc.soniclabs.com"]),
  evm("uni", "Unichain", 130, ["https://unichain-rpc.publicnode.com", "https://mainnet.unichain.org"]),
  evm("mantle", "Mantle", 5000, ["https://mantle-rpc.publicnode.com", "https://rpc.mantle.xyz"]),
  evm("taiko", "Taiko", 167000, ["https://taiko-rpc.publicnode.com", "https://rpc.mainnet.taiko.xyz"]),
  evm("kava", "Kava", 2222, ["https://kava-evm-rpc.publicnode.com", "https://evm.kava.io"]),
  evm("sys", "Syscoin", 57, ["https://syscoin-evm.publicnode.com", "https://rpc.syscoin.org"]),
  evm("pulse", "PulseChain", 369, ["https://pulsechain-rpc.publicnode.com", "https://rpc.pulsechain.com"]),
  evm("nova", "Arbitrum Nova", 42170, ["https://arbitrum-nova-rpc.publicnode.com", "https://nova.arbitrum.io/rpc"]),
  evm("chz", "Chiliz", 88888, ["https://chiliz.publicnode.com", "https://rpc.chiliz.com"]),
  evm("haqq", "HAQQ", 11235, ["https://haqq-evm-rpc.publicnode.com", "https://haqq-evm.publicnode.com"]),
  evm("glmr", "Moonbeam", 1284, ["https://rpc.api.moonbeam.network", "https://moonbeam.public.blastapi.io"]),
  evm("celo", "Celo", 42220, ["https://forno.celo.org", "https://1rpc.io/celo"]),
];

export function chainById(id: ChainId): ChainInfo {
  const found = CHAINS.find((chain) => chain.id === id);
  if (!found) throw new Error("Unknown chain.");
  return found;
}
