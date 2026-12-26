// A payment that the wallet didn't answer, or answered with an error: what
// bitvid finds out about it. The wallet is a stand-in on this machine with
// made-up keys, behind the real connection code. Nothing is paid.
import { refused } from "./test-helpers/only-this-machine.mjs";
import "./test-helpers/no-network-imports.mjs";
import "./test-helpers/setup-localstorage.mjs";
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import * as NostrTools from "nostr-tools";

const { finalizeEvent, generateSecretKey, getPublicKey, nip04 } = NostrTools;
const walletSecret = generateSecretKey();
const walletKey = getPublicKey(walletSecret);
const personSecret = Buffer.from(generateSecretKey()).toString("hex");
const nwcUri = `nostr+walletconnect://${walletKey}?relay=${encodeURIComponent("wss://wallet.example")}&secret=${personSecret}`;

let answers; // method -> (params) => {result} or {error}, null for silence
let methods; // what the wallet says it can do
let asked;

class StandInWallet extends EventTarget {
  static OPEN = 1;
  OPEN = 1;
  readyState = 0;
  constructor() {
    super();
    queueMicrotask(() => {
      this.readyState = 1;
      this.dispatchEvent(new Event("open"));
    });
  }
  say(...message) {
    if (this.readyState === 1) this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
  }
  async send(text) {
    const [type, second, filter] = JSON.parse(text);
    if (type === "REQ" && filter.kinds[0] === 13194) {
      this.say("EVENT", second, finalizeEvent({ kind: 13194, created_at: 1, tags: [], content: methods }, walletSecret));
    } else if (type === "REQ") {
      this.answersTo = second;
    } else if (type === "EVENT") {
      const { method, params } = JSON.parse(await nip04.decrypt(walletSecret, second.pubkey, second.content));
      asked.push(method);
      const answer = answers[method]?.(params);
      if (!answer) return;
      if (answer.after) await new Promise((resolve) => setTimeout(resolve, answer.after));
      const content = await nip04.encrypt(walletSecret, second.pubkey, JSON.stringify({ result_type: method, ...answer }));
      this.say("EVENT", this.answersTo, finalizeEvent({ kind: 23195, created_at: 2, tags: [["p", second.pubkey], ["e", second.id]], content }, walletSecret));
    }
  }
  close() {
    this.readyState = 3;
    // As in a browser: it says so later.
    setTimeout(() => this.dispatchEvent(new Event("close")), 5);
  }
}

globalThis.window ??= globalThis;
window.NostrTools = NostrTools;
globalThis.WebSocket = StandInWallet;
const { sendPayment, resetWalletClient } = await import("../js/payments/nwcClient.js");
const { findPayment, invoiceExpiry, isUnclearPayment, MAYBE_PAID_MESSAGE, NOT_PAID_MESSAGE, PAYMENT_PROBLEM_MESSAGE, PAYMENT_UNANSWERED_MESSAGE } =
  await import("../js/payments/paymentOutcome.js");

const pay = (again = false) => sendPayment("lnbc-test", { settings: { nwcUri }, amountSats: 10, timeoutMs: 60, again });
const ended = (promise) => promise.then((value) => assert.fail(`paid: ${JSON.stringify(value)}`), (error) => error);
const refusal = (code, message = "no") => () => ({ error: { code, message } });

beforeEach(() => {
  resetWalletClient();
  answers = {};
  methods = "pay_invoice lookup_invoice";
  asked = [];
});
after(() => assert.deepEqual(refused, [], "nothing left this machine"));

test("no answer, and the wallet says it was paid: that counts, and nothing more is sent", async () => {
  let looked;
  answers.lookup_invoice = (params) => {
    looked = params;
    return { result: { type: "outgoing", state: "settled", preimage: "ab".repeat(32) } };
  };
  const payment = await pay();
  assert.equal(payment.result.preimage, "ab".repeat(32));
  assert.deepEqual(looked, { invoice: "lnbc-test" });
  assert.deepEqual(asked, ["pay_invoice", "lookup_invoice"]);
});

test("no answer, and the wallet says it wasn't paid: Send may send it again", async () => {
  answers.lookup_invoice = () => ({ result: { type: "outgoing", state: "failed" } });
  const error = await ended(pay());
  assert.equal(error.message, NOT_PAID_MESSAGE);
  assert.equal(isUnclearPayment(error), false);
});

test("no answer from a wallet that can't be asked: nobody can tell", async () => {
  methods = "pay_invoice get_balance";
  const error = await ended(pay());
  assert.equal(error.message, PAYMENT_UNANSWERED_MESSAGE);
  assert.equal(isUnclearPayment(error), true);
  assert.deepEqual(asked, ["pay_invoice"]);
});

test("the wallet doesn't know the invoice: it may not have got to it yet, so nobody can tell", async () => {
  answers.lookup_invoice = refusal("NOT_FOUND");
  assert.equal(isUnclearPayment(await ended(pay())), true);
});

test("a refusal before paying stays what it is, and the wallet isn't asked", async () => {
  for (const code of ["INSUFFICIENT_BALANCE", "QUOTA_EXCEEDED", "RESTRICTED", "UNAUTHORIZED", "RATE_LIMITED", "NOT_IMPLEMENTED"]) {
    asked = [];
    answers.pay_invoice = refusal(code, `Refused: ${code}`);
    const error = await ended(pay());
    assert.equal(error.message, `Refused: ${code}`);
    assert.equal(isUnclearPayment(error), false, code);
    assert.deepEqual(asked, ["pay_invoice"], code);
  }
});

test("any other error may come after the payment began: the wallet is asked", async () => {
  answers.pay_invoice = refusal("INTERNAL", "Something broke");
  answers.lookup_invoice = refusal("NOT_IMPLEMENTED");
  assert.equal((await ended(pay())).message, PAYMENT_PROBLEM_MESSAGE);
  answers.lookup_invoice = () => ({ result: { state: "settled", preimage: "cd".repeat(32) } });
  assert.equal((await pay()).result.preimage, "cd".repeat(32));
  answers.lookup_invoice = () => ({ result: { state: "failed" } });
  const error = await ended(pay());
  assert.equal(error.message, "Something broke");
  assert.equal(isUnclearPayment(error), false);
});

test("still on its way: asked again, and unclear when it stays so", async () => {
  const states = ["pending", "settled"];
  const error = new Error("Wallet request timed out.");
  const ask = async () => ({ result: { state: states.shift() ?? "pending" } });
  assert.equal((await findPayment({ invoice: "lnbc-test", error, ask, pause: 1 })).result.state, "settled");
  assert.equal(isUnclearPayment(await ended(findPayment({ invoice: "lnbc-test", error, ask, pause: 1 }))), true);
});

test("an answer without a state doesn't count as paid", async () => {
  const error = new Error("Wallet request timed out.");
  const ask = async () => ({ result: { preimage: "ab".repeat(32) } });
  assert.equal(isUnclearPayment(await ended(findPayment({ invoice: "lnbc-test", error, ask, pause: 1 }))), true);
});

test("the same invoice again: paid by now, so nothing is sent", async () => {
  await ended(pay());
  asked = [];
  answers.lookup_invoice = () => ({ result: { state: "settled", preimage: "ab".repeat(32) } });
  assert.equal((await pay(true)).result.preimage, "ab".repeat(32));
  assert.deepEqual(asked, ["lookup_invoice"]);
});

test("the same invoice again, still on its way: nothing more is sent", async () => {
  answers.lookup_invoice = () => ({ result: { state: "pending" } });
  assert.equal((await ended(pay(true))).message, MAYBE_PAID_MESSAGE);
  assert.deepEqual(asked, ["lookup_invoice"]);
});

test("a wallet that can't be asked refuses the same invoice as already paid: that is a success", async () => {
  methods = "pay_invoice";
  assert.equal(isUnclearPayment(await ended(pay())), true);
  for (const message of ["invoice is already paid", "This invoice has already been paid", "Already settled"]) {
    answers.pay_invoice = refusal("OTHER", message);
    assert.ok(await pay(true), message);
  }
  assert.deepEqual(asked, Array(4).fill("pay_invoice"));
});

test("a new invoice that is refused with those words is no success", async () => {
  methods = "pay_invoice";
  answers.pay_invoice = refusal("OTHER", "invoice is already paid");
  assert.equal(isUnclearPayment(await ended(pay())), true);
});

test("the same invoice again and an error in other words: it may have been paid", async () => {
  methods = "pay_invoice";
  answers.pay_invoice = refusal("OTHER", "duplicate payment hash");
  const error = await ended(pay(true));
  assert.equal(error.message, MAYBE_PAID_MESSAGE);
  assert.equal(isUnclearPayment(error), true);
});

test("the answer comes late: the next Send counts it and sends nothing", async () => {
  methods = "pay_invoice";
  answers.pay_invoice = () => ({ after: 120, result: { preimage: "ef".repeat(32) } });
  assert.equal(isUnclearPayment(await ended(pay())), true);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal((await pay(true)).result.preimage, "ef".repeat(32));
  assert.deepEqual(asked, ["pay_invoice"]);
});

test("when an invoice ends is read from the invoice itself", () => {
  // Example invoices from the BOLT 11 text: one without an expiry, one with 60 seconds.
  const plain =
    "lnbc1pvjluezsp5zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygspp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdpl2pkx2ctnv5sxxmmwwd5kgetjypeh2ursdae8g6twvus8g6rfwvs8qun0dfjkxaq9qrsgq357wnc5r2ueh7ck6q93dj32dlqnls087fxdwk8qakdyafkq3yap9us6v52vjjsrvywa6rt52cm9r9zqt8r2t7mlcwspyetp5h2tztugp9lfyql";
  const minute =
    "lnbc2500u1pvjluezsp5zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygspp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdq5xysxxatsyp3k7enxv4jsxqzpu9qrsgquk0rl77nj30yxdy8j9vdx85fkpmdla2087ne0xh8nhedh8w27kyke0lp53ut353s06fv3qfegext0eh0ymjpf39tuven09sam30g4vgpfna3rh";
  assert.equal(invoiceExpiry(plain), 1496314658 + 3600);
  assert.equal(invoiceExpiry(minute), 1496314658 + 60);
  assert.equal(invoiceExpiry("lnbc-test", 1000), 4600);
});
