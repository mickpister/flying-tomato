import { useState, type ReactNode } from "react";
import { BookOpen, CircleHelp, Compass, Mail } from "lucide-react";
import { WikiAsk, WikiStart, WikiTech } from "./wiki-pages";
import { Card } from "./ui";

const BUG = "report_flying_tomato_bugs@gobbledygook.me";

type Page = "start" | "ask" | "tech";

const PAGES: { id: Page; label: string; icon: typeof Compass }[] = [
  { id: "start", label: "How to", icon: Compass },
  { id: "ask", label: "Questions", icon: CircleHelp },
  { id: "tech", label: "Technical", icon: BookOpen },
];

export function WikiView() {
  const [page, setPage] = useState<Page>("start");
  return (
    <div className="grid gap-3">
      <Card>
        <h1 className="text-xl text-fg">Wiki</h1>
        <p className="mt-1 text-sm text-muted">Read this before you tap around. Short steps. Plain words.</p>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {PAGES.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setPage(item.id)}
              className={`flex min-h-16 flex-col items-center justify-center gap-1 rounded-2xl border text-xs ${page === item.id ? "border-clove text-clove" : "border-line text-muted"}`}
            >
              <item.icon className="size-5" />
              {item.label}
            </button>
          ))}
        </div>
      </Card>
      {page === "start" ? <WikiStart /> : null}
      {page === "ask" ? <WikiAsk /> : null}
      {page === "tech" ? <WikiTech /> : null}
      <Card>
        <p className="flex items-center gap-2 text-sm text-fg">
          <Mail className="size-4 text-clove" />
          Something broke?
        </p>
        <p className="mt-2 text-sm text-muted">
          Send a mail to{" "}
          <a className="break-all text-clove" href={`mailto:${BUG}`}>
            {BUG}
          </a>
          . Say what you tapped, what you saw, and the phone you use. Do not send your 24 words. Do not send a private key.
        </p>
      </Card>
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <div className="mt-3">
      <p className="text-sm font-medium text-fg">
        {n}. {title}
      </p>
      <p className="mt-1 text-sm text-muted">{children}</p>
    </div>
  );
}

function Start() {
  return (
    <Card>
      <h2 className="text-lg text-fg">How to use Flying Tomato</h2>
      <p className="mt-2 text-sm text-muted">
        Flying Tomato is a phone app. You can talk to people, call them, hold coins, trade, and open a public room. A chat with one person stays private. A forum thread is public, and only the person who paid puts it up.
      </p>
      <Step n={1} title="Open the app the first time">
        You will see a black box. Tap the box. Drag your finger in any path. Keep going until the box says 100%. That drawing is how the phone picks your 24 words. Two people will not get the same words.
      </Step>
      <Step n={2} title="Write the 24 words down">
        The words come from a fixed list. Write them on paper, in order, word 1 through word 24. You can copy them. You can also type them back to check. If one word is wrong, the phone will not open the account.
      </Step>
      <Step n={3} title="Know what the words do">
        The 24 words open your account. Chats and calls need these words. The words stay on this phone. They are not sent to a server. They are not sent to another phone. If someone asks you to read the words out, say no.
      </Step>
      <Step n={4} title="Save the wallet file if you make a coin wallet">
        A coin wallet is optional. If you add Bitcoin, Ethereum, Solana, or another coin, also save wallet.dat. The words alone do not bring back an imported key. The file alone does not open the account. You need both.
      </Step>
      <Step n={5} title="A PIN is only a screen lock">
        You can set a 6-digit PIN and a screen password. You can also use a fingerprint if the phone has one. That lock only opens this phone. It is not a wallet key and it is not the 24 words. A new install still needs the 24 words, and the wallet file if you saved one.
      </Step>
      <Step n={6} title="Find a person">
        Tap People. Type a phone number, a name, or @name. If the app is on their phone, you can also send a WhatsApp link. The link carries the number and the @name. When they open it, the app searches for that person. They must say yes before a chat starts.
      </Step>
      <Step n={7} title="Chat">
        Tap Chats. Pick the person. Type. Tap the arrow. A private chat is not published. There is no Publish button on a private chat. If they are offline, the note sits until they come back. You can also send a photo or a file.
      </Step>
      <Step n={8} title="Call">
        Tap Calls. Pick a person you already approved. Voice uses the people who are online. More people online can mean a clearer call. The call does not go out over the public I2P network. It stays on this app's own paths.
      </Step>
      <Step n={9} title="Add a coin">
        Tap Wallet. Pick the coin. Tap Add wallet. You can hold up to six addresses of the same coin. The coin mark is small. The color behind it is only a glow. The name sits under the mark.
      </Step>
      <Step n={10} title="Send or request">
        Tap Send. Pick the coin. You will see the balance. Type how much. A red button sends. A green button requests. The app asks you to confirm a send. You can also show a QR code for your public address, or scan someone else's public address with the camera. A watch-only address can show a balance. It cannot send.
      </Step>
      <Step n={11} title="Import a key you already have">
        On Wallet, paste a private key that is 64 letters and numbers. Do not type 0x in front. That key is stored in wallet.dat. Save the file after you import. The 24 words plus that file bring the key back. The key can send, receive, and sign a note. It can also pay a forum thread or a shop.
      </Step>
      <Step n={12} title="Connect Phantom or MetaMask">
        Phantom is for Solana. MetaMask is for Ethereum. On Wallet, tap Connect Phantom or Connect MetaMask. The phone opens that app. You approve there. Then you come back. Those wallets are not your 24 words. They can pay a fee or move funds. If Phantom is not installed, the store opens. Do not stay on a page that says market://. That was a bug. Update if you still see it.
      </Step>
      <Step n={13} title="Start a forum thread">
        Tap Forum. Type a name. Pick a size: 8, 32, 128, or 256 MB. Tap Pay and start thread. The app looks first. If there is no Solana address, it says so. If there is no Ethereum wallet, it says so. If the balance is zero, it says so. Then you can tap Connect Phantom or Connect MetaMask on that same screen. The fee is 0.05 SOL, or the same value in ETH that day. The person who pays is the host. The thread stays up only while that phone is online. Tap Reply under a line to answer that line. The phone saves the thread as nested notes, not one long box.
      </Step>
      <Step n={14} title="Open a shop">
        Tap Market. Name the shop. Pay 0.1 SOL, or the same value in ETH. A shop holds at most 15 items. Each picture must be 2 MB or less. Photos and GIFs are allowed. Video is not. When you go offline, the shop drops off. When you come back, it can come back. To restore it you need three things: the 24 words, wallet.dat (it holds the payment proof), and the container backup.
      </Step>
      <Step n={15} title="Trade">
        Tap Exchange. You only see coins you opened. Live prices are for those coins. A swap takes a 0.25% fee for the network. Gas on Ethereum moves up and down. The app reads the current gas before you send.
      </Step>
      <Step n={16} title="NFTs">
        Tap NFTs. This is the gallery for pictures and tokens tied to a coin you hold, including Solana, Ethereum, Bitcoin ordinals, and Polygon. You can look at them apart from the send screen.
      </Step>
      <Step n={17} title="If the app closes or shows an error">
        The app keeps an error log on the phone. When you write to the bug address, say the words on the screen. Do not attach your words or your wallet file.
      </Step>
    </Card>
  );
}

function Ask() {
  const rows: { q: string; a: string }[] = [
    { q: "What is this app?", a: "A private chat, a call button, a coin wallet, a public forum, and a small shop. One app." },
    { q: "Do I have to make a coin wallet?", a: "No. Chat and calls need the 24 words. Coins are extra." },
    { q: "Where do I write the 24 words?", a: "On paper, in order. The phone can copy them. A screenshot is a bad place. A chat is a bad place." },
    { q: "Can I get the same 24 words as my friend?", a: "No. You tap and drag until 100%. That drawing is yours. The word list is shared. The order is not." },
    { q: "I lost the words. Can you send them back?", a: "No. They never left the phone. Nobody else has a copy unless you made one." },
    { q: "What is wallet.dat?", a: "A file. It holds the coin list and any key you imported. Save it. Keep it with the 24 words, or keep them in two safe places. You need both to get the coins back." },
    { q: "What is the PIN?", a: "A screen lock, together with a password. It is not the 24 words and it does not open a wallet." },
    { q: "Why is there no Publish button on my chat?", a: "A chat is private. It is not a forum. Only a paid forum thread is public." },
    { q: "Who can read my chat?", a: "You, and the people in that chat. Not the forum. Not a shop." },
    { q: "The other person is offline. Did my note vanish?", a: "No. It waits. When they open the app, they can receive it." },
    { q: "How do I start a public thread?", a: "Forum. Name it. Pay 0.05 SOL, or the ETH amount shown. Stay online if you want others to see it." },
    { q: "I have no Solana and no Ethereum. What now?", a: "The forum tells you that in one line. Tap Connect Phantom for Solana, or Connect MetaMask for Ethereum." },
    { q: "My balance is zero. Can I still post?", a: "Not from an empty wallet. Connect a wallet that can pay, or add funds first." },
    { q: "What does the host pay?", a: "0.05 SOL to open a thread. 0.1 SOL to open a shop. A swap pays 0.25% to the network." },
    { q: "Why did my thread disappear?", a: "The host went offline, or took it down. It can come back when that phone is online again." },
    { q: "Can I reply to one line?", a: "Yes. Tap Reply under that line. Your note sits under it." },
    { q: "Can I sell a video in the shop?", a: "No. Pictures and GIFs only, up to 2 MB each, up to 15 items." },
    { q: "Is a tracked address my money?", a: "No. Track shows a public balance. It cannot send." },
    { q: "I pasted a key with 0x. Why did it fail?", a: "Leave the 0x off. The key is 64 characters." },
    { q: "Phantom opened a page that says Webpage not available.", a: "That was the store link stuck inside the app. Install the newest build. Connect Phantom should open Phantom, or the store, not that error page." },
    { q: "Where do I report a bug?", a: `Mail ${BUG}. Say what you tapped and what you saw. Do not send your 24 words or a private key.` },
  ];
  return (
    <Card>
      <h2 className="text-lg text-fg">Questions and answers</h2>
      {rows.map((row) => (
        <div key={row.q} className="mt-3">
          <p className="text-sm font-medium text-fg">{row.q}</p>
          <p className="mt-1 text-sm text-muted">{row.a}</p>
        </div>
      ))}
    </Card>
  );
}

function Tech() {
  return (
    <Card>
      <h2 className="text-lg text-fg">Technical notes</h2>
      <p className="mt-2 text-sm text-muted">
        This page names the real pieces. The How to page is enough to use the app. This page is for someone checking the work.
      </p>
      <Step n={1} title="Words">
        The 24 words are BIP39 words. You fill a pool by tapping and dragging. The phone hashes that pool and picks words with no repeats. A wrong word fails the checksum. Two drawings do not produce the same order.
      </Step>
      <Step n={2} title="What never leaves the phone">
        The 24 words and a private key are blocked from outbound messages. A screen that shows the words is not a page another phone can request. Export of the words is tied to this device after the first wallet exists. A fresh install can still recover with the words you wrote down, plus wallet.dat if you use coins.
      </Step>
      <Step n={3} title="wallet.dat">
        The file is encrypted. Opening it needs the 24 words. Imported keys live in that file. Payment proofs for a shop also live there. Without the file, an imported key is gone. Without the words, the file does not open.
      </Step>
      <Step n={4} title="Sign in place">
        Wallet has Sign with this wallet. It signs a short note with the selected key and then wipes the key from memory. The signature is shown. The key is not sent.
      </Step>
      <Step n={5} title="Outside wallets">
        Phantom uses its connect link and returns to flyingtomato://phantom. MetaMask is asked to sign or send from the address you approved. Neither one replaces the 24 words.
      </Step>
      <Step n={6} title="Forum">
        A public thread costs 0.05 SOL, or the ETH amount at the live SOL and ETH prices. The host phone sends a heartbeat. If the heartbeat stops, the thread drops off the list. Lines are stored as JSON. Each reply has a parent id, so the tree is the thread, not a single text box. Private chats are a different store. They are not forum posts.
      </Step>
      <Step n={7} title="Shop">
        A shop costs 0.1 SOL, or the ETH equivalent. The public card shows the @name, a child hash, and prices. The child hash is made from the chat key, not from a coin account. Pictures stay in the encrypted container. Restore needs the words, wallet.dat, and the container backup.
      </Step>
      <Step n={8} title="Fees">
        Swaps send 0.25% to the Ethereum address 0x827775027B4A7e427906db276EEF64D472cC2eFc. Solana fees go to 2MatoPuRcWersfTkPBV2pSKmsbsQsvdEvXoWgh3L3Gog. Ethereum gas is read before a send and can change.
      </Step>
      <Step n={9} title="Paths">
        File pieces and voice use this app's own framing. The header is not the public I2P garlic network. More peers can move a file faster and can give a call more room. People search is by number, name, or @name. A new person must be approved before mail or a call.
      </Step>
      <Step n={10} title="Bugs">
        Crashes and thrown errors are written to an error log on the phone. Report them to {BUG}. Do not include a seed phrase or a private key in that mail.
      </Step>
    </Card>
  );
}
