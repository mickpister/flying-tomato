import { useEffect, useState } from "react";
import { useFlyingTomato } from "@/lib/flyingtomato/store";
import { exportContainer, restoreContainer } from "@/lib/flyingtomato/container";
import { ethText, threadQuote } from "@/lib/flyingtomato/forum";
import {
  bindShop,
  findShops,
  imageOk,
  listShops,
  payShopEth,
  payShopSol,
  proofFrom,
  saveShop,
  seedShop,
  SHOP_LAMPORTS,
  shopQuoteWei,
  type Shop,
  type ShopItem,
} from "@/lib/flyingtomato/market";
import type { MarketCard } from "@/lib/flyingtomato/directory";
import { seedExempt } from "@/lib/flyingtomato/seed-cert";
import { openMetaMaskSend, openNetworkSolanaPay } from "@/lib/flyingtomato/external-wallets";
import { openWalletDat, readBalance } from "@/lib/flyingtomato/wallets";
import { BackupOffer, MetaMaskIcon, PayChoice, PhantomIcon, TomatoMark } from "./pay-gate";
import { Button, Card } from "./ui";

function download(name: string, text: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}

export function MarketView() {
  const secrets = useFlyingTomato((s) => s.secrets);
  const listWallets = useFlyingTomato((s) => s.listWallets);
  const noteProof = useFlyingTomato((s) => s.noteProof);
  const exportWalletDat = useFlyingTomato((s) => s.exportWalletDat);
  const [shops, setShops] = useState<Shop[]>([]);
  const [found, setFound] = useState<(MarketCard & { at: number })[]>([]);
  const [title, setTitle] = useState("");
  const [query, setQuery] = useState("");
  const [eth, setEth] = useState("");
  const [note, setNote] = useState("");
  const [current, setCurrent] = useState<string | null>(null);
  const [seeding, setSeeding] = useState<string | null>(null);
  const [itemName, setItemName] = useState("");
  const [price, setPrice] = useState("");
  const [kind, setKind] = useState<"digital" | "physical">("physical");
  const [unit, setUnit] = useState<"SOL" | "ETH">("SOL");
  const [address, setAddress] = useState("");
  const [walletFile, setWalletFile] = useState("");
  const [containerFile, setContainerFile] = useState("");
  const [offer, setOffer] = useState(false);
  const shop = shops.find((item) => item.id === current) ?? null;
  const wallets = secrets ? listWallets() : [];
  const sol = wallets.find((item) => item.chain === "sol");
  const ethWallet = wallets.find((item) => item.chain === "eth");

  function reload() {
    if (!secrets) return;
    setShops(listShops(secrets.mnemonic, secrets.keyring));
  }

  useEffect(() => {
    void threadQuote()
      .then((quote) => setEth(ethText(shopQuoteWei(quote.ethWei))))
      .catch(() => undefined);
    reload();
  }, [secrets]);

  useEffect(() => {
    if (!secrets || !seeding) return;
    const beat = () => {
      const row = listShops(secrets.mnemonic, secrets.keyring).find((item) => item.id === seeding);
      if (row) void seedShop(secrets.edSecret, row).catch(() => undefined);
    };
    beat();
    const timer = window.setInterval(beat, 8000);
    return () => window.clearInterval(timer);
  }, [secrets, seeding]);

  async function finishPaid(paid: { chain: "sol" | "eth"; tx: string; payer: string; wei?: string }) {
    if (!secrets) return;
    const id = Math.random().toString(16).slice(2, 10);
    const next = bindShop(secrets.edSecret, secrets.edPub, secrets.handle, { id, title: title.trim(), items: [], proof: paid });
    saveShop(secrets.mnemonic, secrets.keyring, next);
    noteProof(proofFrom(next));
    reload();
    setCurrent(id);
    setSeeding(id);
    setOffer(true);
    setNote("");
  }

  async function openShop() {
    if (!secrets || !title.trim()) return;
    if (seedExempt(secrets.handle)) {
      void finishPaid({ chain: "sol", tx: "seed", payer: secrets.handle });
      return;
    }
    setNote("Paying 0.1 SOL from the wallet on this phone.");
    try {
      let paid: { chain: "sol" | "eth"; tx: string; payer: string; wei?: string } | null = null;
      if (sol) {
        const bal = await readBalance("sol", sol.address);
        if (bal.units >= SHOP_LAMPORTS) {
          paid = { chain: "sol", tx: await payShopSol(secrets.mnemonic, secrets.keyring, sol), payer: sol.address };
        }
      }
      if (!paid && ethWallet) {
        const bal = await readBalance("eth", ethWallet.address);
        const quote = await threadQuote();
        if (bal.units >= shopQuoteWei(quote.ethWei)) {
          const got = await payShopEth(secrets.mnemonic, secrets.keyring, ethWallet);
          paid = { chain: "eth", ...got, payer: ethWallet.address };
        }
      }
      if (!paid?.tx) {
        if (!sol && !ethWallet) setNote("No Solana or Ethereum wallet on this phone. Pay with Phantom or MetaMask.");
        else setNote("This phone's wallet does not cover 0.1 SOL. Pay with Phantom or MetaMask.");
        return;
      }
      await finishPaid(paid);
    } catch (err) {
      setNote(err instanceof Error ? err.message : "The marketplace was not opened.");
    }
  }

  function addItem(image?: ShopItem["image"], digital?: ShopItem["digital"]) {
    if (!secrets || !shop) return;
    if (shop.items.length >= 15) {
      setNote("A marketplace holds 15 items.");
      return;
    }
    const item: ShopItem = {
      id: Math.random().toString(16).slice(2, 8),
      name: itemName.trim(),
      kind,
      price: price.trim(),
      unit,
      image,
      address: kind === "physical" ? address.trim() : undefined,
      digital,
    };
    if (!item.name || !item.price) {
      setNote("Name the item and set a price.");
      return;
    }
    saveShop(secrets.mnemonic, secrets.keyring, { ...shop, items: [...shop.items, item] });
    reload();
    setItemName("");
    setPrice("");
    setAddress("");
  }

  return (
    <div className="grid gap-3">
      <Card>
        <h1 className="text-xl text-fg">Marketplace</h1>
        <p className="mt-1 text-sm text-muted">
          A shop is a seeded form, not a page you write. It lists at most 15 items. Pictures stay encrypted in your container. Opening one costs 0.1 SOL, or {eth || "the live ETH equivalent"}. The wallet on this phone pays first.
        </p>
      </Card>
      <Card>
        <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Shop name" className="min-h-11 w-full rounded-full border border-line bg-bg px-3 text-sm text-fg" />
        <div className="mt-4 border-t border-line pt-3">
          <p className="text-xs uppercase tracking-wide text-muted">Invoice</p>
          <div className="mt-2 flex items-baseline justify-between gap-3">
            <span className="text-sm text-fg">Marketplace, 15 items</span>
            <span className="text-sm text-fg">0.1 SOL</span>
          </div>
          <p className="mt-1 text-right text-xs text-muted">{eth ? `or ${eth} ETH, the same value today` : "or the same value in ETH"}</p>
          <p className="mt-3 text-center text-sm text-fg">Pay now</p>
          <div className="mt-2 flex gap-2">
            <PayChoice label="Flying Tomato" mark={<TomatoMark />} onClick={() => void openShop()} />
            <PayChoice
              label="Phantom"
              mark={<PhantomIcon bare />}
              onClick={() => {
                if (!title.trim()) {
                  setNote("Name the shop first.");
                  return;
                }
                openNetworkSolanaPay(SHOP_LAMPORTS, "Marketplace");
                setNote("Phantom is opening a payment to the network address. It builds the transaction. This phone does not.");
              }}
            />
            <PayChoice
              label="MetaMask"
              mark={<MetaMaskIcon bare />}
              onClick={() => {
                if (!title.trim()) {
                  setNote("Name the shop first.");
                  return;
                }
                void threadQuote()
                  .then((quote) => {
                    openMetaMaskSend(shopQuoteWei(quote.ethWei));
                    setNote("MetaMask is opening. Confirm the Ethereum payment. It matches 0.1 SOL.");
                  })
                  .catch((err) => setNote(err instanceof Error ? err.message : "MetaMask did not open."));
              }}
            />
          </div>
        </div>
        {note ? <p className="mt-3 text-center text-sm text-muted">{note}</p> : null}
      </Card>
      {offer && secrets ? (
        <BackupOffer
          title="Payment received"
          body="The network address received the fee. Your encrypted container is ready. It holds this shop. Download it now, or skip."
          onDownload={() => {
            download("container.json", exportContainer(secrets.mnemonic, secrets.keyring));
            setOffer(false);
            setNote("Backup saved. You are responsible for keeping that file.");
          }}
          onSkip={() => {
            setOffer(false);
            setNote("Skipped. You are responsible for downloading a backup later.");
          }}
        />
      ) : null}
      {shops.map((item) => (
        <Card key={item.id}>
          <button type="button" className="w-full text-left" onClick={() => setCurrent(item.id)}>
            <p className="text-lg text-fg">{item.title}</p>
            <p className="break-all text-xs text-muted">
              {item.items.length} of 15 · {seeding === item.id ? "seeding" : "down"} · {item.child.slice(0, 16)}…
            </p>
          </button>
          <div className="mt-2 flex justify-center">
            <Button variant="quiet" onClick={() => setSeeding(seeding === item.id ? null : item.id)}>
              {seeding === item.id ? "Take it down" : "Seed it"}
            </Button>
          </div>
        </Card>
      ))}
      {shop ? (
        <Card>
          <h2 className="text-lg text-fg">{shop.title}</h2>
          <div className="mt-2 grid gap-2">
            {shop.items.map((item) => (
              <div key={item.id}>
                <p className="text-sm text-fg">
                  {item.name} · {item.price} {item.unit} · {item.kind}
                </p>
                {item.image ? <img src={`data:${item.image.mime};base64,${item.image.body}`} alt="" className="mt-1 max-h-32 rounded-xl" /> : null}
              </div>
            ))}
          </div>
          <input value={itemName} onChange={(event) => setItemName(event.target.value)} placeholder="Item" className="mt-3 min-h-11 w-full rounded-full border border-line bg-bg px-3 text-sm text-fg" />
          <input value={price} onChange={(event) => setPrice(event.target.value)} placeholder="Price" className="mt-2 min-h-11 w-full rounded-full border border-line bg-bg px-3 text-sm text-fg" />
          {kind === "physical" ? (
            <input value={address} onChange={(event) => setAddress(event.target.value)} placeholder="Delivery address, kept in the container" className="mt-2 min-h-11 w-full rounded-full border border-line bg-bg px-3 text-sm text-fg" />
          ) : null}
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            <Button variant={kind === "physical" ? "primary" : "quiet"} onClick={() => setKind("physical")}>Physical</Button>
            <Button variant={kind === "digital" ? "primary" : "quiet"} onClick={() => setKind("digital")}>Digital</Button>
            <Button variant={unit === "SOL" ? "primary" : "quiet"} onClick={() => setUnit("SOL")}>SOL</Button>
            <Button variant={unit === "ETH" ? "primary" : "quiet"} onClick={() => setUnit("ETH")}>ETH</Button>
          </div>
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            <Button onClick={() => addItem()}>Add item</Button>
            <label className="grid min-h-11 cursor-pointer place-items-center rounded-full border border-line px-3 text-xs text-fg">
              Picture
              <input
                type="file"
                accept="image/jpeg,image/png,image/gif,image/webp,image/bmp,image/avif"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (!file || !imageOk(file.type, file.size)) {
                    setNote("Use an image under 2 MB. No video.");
                    return;
                  }
                  const reader = new FileReader();
                  reader.onload = () => {
                    const raw = String(reader.result ?? "");
                    addItem({ mime: file.type, body: raw.slice(raw.indexOf(",") + 1) });
                  };
                  reader.readAsDataURL(file);
                }}
              />
            </label>
          </div>
        </Card>
      ) : null}
      <Card>
        <h2 className="text-lg text-fg">Find a shop</h2>
        <div className="mt-2 flex gap-2">
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="@username" className="min-h-11 min-w-0 flex-1 rounded-full border border-line bg-bg px-3 text-sm text-fg" />
          <Button onClick={() => void findShops(query).then(setFound).catch(() => setNote("The directory did not answer."))}>Search</Button>
        </div>
        {found.map((item) => (
          <p key={item.id} className="mt-2 text-sm text-fg">
            @{item.host} · {item.title} · {item.items.length} items
          </p>
        ))}
      </Card>
      <Card>
        <h2 className="text-lg text-fg">Three-part backup</h2>
        <p className="mt-1 text-sm text-muted">Restore needs the recovery phrase, wallet.dat with the payment proof, and this container. One file alone restores nothing.</p>
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          <Button variant="quiet" disabled={!secrets} onClick={() => secrets && download("container.json", exportContainer(secrets.mnemonic, secrets.keyring))}>
            Download container
          </Button>
          <Button variant="quiet" onClick={() => download("wallet.dat", exportWalletDat())}>
            Download wallet.dat
          </Button>
        </div>
        <input
          type="file"
          accept="application/json,.dat,.json"
          className="mt-3 block w-full text-xs text-muted"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void file.text().then((text) => (file.name.includes("container") ? setContainerFile(text) : setWalletFile(text)));
          }}
        />
        <input
          type="file"
          accept="application/json,.dat,.json"
          className="mt-2 block w-full text-xs text-muted"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void file.text().then((text) => (text.includes("FLYING-TOMATO-CONTAINER") ? setContainerFile(text) : setWalletFile(text)));
          }}
        />
        <div className="mt-3 flex justify-center">
          <Button
            disabled={!secrets || !walletFile || !containerFile}
            onClick={() => {
              if (!secrets) return;
              try {
                const history = openWalletDat(secrets.mnemonic, secrets.keyring, walletFile);
                restoreContainer(secrets.mnemonic, secrets.keyring, containerFile, history.proofs ?? []);
                reload();
                setNote("Restored. The phrase, the wallet file, and the container all matched.");
              } catch (err) {
                setNote(err instanceof Error ? err.message : "The restore was refused.");
              }
            }}
          >
            Restore
          </Button>
        </div>
      </Card>
    </div>
  );
}
