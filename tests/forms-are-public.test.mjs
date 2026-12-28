// What somebody writes in a form is public. Each form says so before the first
// field, and the field for a contact address points to it.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { JSDOM } from "jsdom";

const FORMS = [
  ["content-appeals", "contactMethod"],
  ["feedback", "preferredContact"],
  ["bug-fix"],
  ["request"],
];

for (const [name, contactField] of FORMS) {
  test(`${name}: says that it is public before the first field`, async () => {
    const file = new URL(`../components/iframe_forms/iframe-${name}-form.html`, import.meta.url);
    const { document } = new JSDOM(await readFile(file, "utf8")).window;
    const note = document.getElementById("publicNote");
    assert.equal(
      note.textContent.replace(/\s+/g, " ").trim(),
      contactField
        ? "Everything you write here is public, your contact address too."
        : "Everything you write here is public.",
    );
    const first = document.querySelector("form input, form textarea, form select");
    assert.ok(note.compareDocumentPosition(first) & 4, "the note comes first");
    const contact = document.querySelector('[placeholder*="email"]');
    assert.equal(contact?.id, contactField);
    assert.equal(contact?.getAttribute("aria-describedby"), contactField && "publicNote");
  });
}
