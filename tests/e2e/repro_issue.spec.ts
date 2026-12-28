import { test, expect } from './helpers/instrumentedTest';
import { startRelay } from '../../scripts/agent/simple-relay.mjs';
import { WebSocket } from 'ws';
import { SITE_CONFIG, adminList, withMadeUpAdmin } from './helpers/adminLists';
import { CLIP } from './helpers/clip';
import { finalizeEvent, getPublicKey, nip19 } from 'nostr-tools';

// Polyfill WebSocket for node environment
if (!global.WebSocket) {
    global.WebSocket = WebSocket;
}

test.describe('Embed Player', () => {
  let relayServer;
  let RELAY_URL;

  test.beforeEach(async ({}, testInfo) => {
    const port = 8900 + (testInfo.workerIndex * 10);
    RELAY_URL = `ws://127.0.0.1:${port}`;
    relayServer = startRelay(port);
  });

  test.afterEach(async () => {
    if (relayServer) {
        await relayServer.close();
    }
  });

  test('reproduce embed resetStats error', async ({ page }) => {
    // 1. Create a dummy video event
    const sk = Uint8Array.from(Buffer.from('7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b', 'hex'));
    const pk = getPublicKey(sk);

    const event = finalizeEvent({
      kind: 30078,
      created_at: Math.floor(Date.now() / 1000),
      tags: [
        ['d', 'test-video'],
        ['t', 'video'],
        ['title', 'Test Video'],
      ],
      content: JSON.stringify({
        version: 3, title: 'Test Video', videoRootId: 'test-video', mode: 'live',
        isPrivate: false, deleted: false, url: 'https://example.com/video.mp4',
      }),
      pubkey: pk,
    }, sk);

    // 2. Publish event to local relay
    await new Promise((resolve, reject) => {
        const ws = new WebSocket(RELAY_URL);
        ws.on('open', () => {
            ws.send(JSON.stringify(['EVENT', event]));
        });
        ws.on('message', (msg) => {
            const data = JSON.parse(msg.toString());
            if (data[0] === 'OK') {
                ws.close();
                resolve();
            }
        });
        ws.on('error', (e) => {
            reject(e);
        });
    });

    // The site's lists, with this creator on the approved one: nobody else's video plays.
    relayServer.seedEvent(adminList('whitelist', [sk]));
    relayServer.seedEvent(adminList('blacklist', []));
    await page.route(`**${SITE_CONFIG}*`, async (route) => {
      const answer = await route.fetch();
      await route.fulfill({ response: answer, body: withMadeUpAdmin(await answer.text()) });
    });

    await page.route('https://example.com/video.mp4', (route) =>
      route.fulfill({
        status: 200,
        headers: { 'access-control-allow-origin': '*', 'content-type': 'video/webm' },
        body: CLIP,
      }));

    // 3. Construct nevent
    const nevent = nip19.neventEncode({
        id: event.id,
        relays: [RELAY_URL]
    });

    // 4. Navigate
    const consoleMessages = [];
    page.on('console', msg => consoleMessages.push(msg.text()));

    const errors = [];
    page.on('pageerror', err => {
        errors.push(err);
        console.log('PAGE ERROR:', err.message);
    });

    // Force local storage cleanup or setup if needed
    // The memory said: "Frontend verification scripts using Playwright must inject localStorage.setItem('hasSeenDisclaimer', 'true')"
    await page.addInitScript((relay) => {
        localStorage.setItem('hasSeenDisclaimer', 'true');
        localStorage.setItem('__bitvidTestMode__', '1');
        localStorage.setItem('__bitvidTestRelays__', JSON.stringify([relay]));
    }, RELAY_URL);

    const embedUrl = `/embed.html?pointer=${nevent}&playback=url`;
    await page.goto(embedUrl);

    // 5. Wait for video attempt
    // We expect the status to change from "Loading video..."
    // If it crashes, it might not change, or it might change to "Resolving..." then crash.

    // The player has the video.
    await expect
      .poll(() => page.locator('#embedVideo').evaluate((video) => (video as HTMLVideoElement).src), { timeout: 60000 })
      .toContain('example.com/video.mp4');

    // Check for the specific error
    const typeError = errors.find(e => e.message && e.message.includes('this.videoModal.resetStats is not a function'));
    if (typeError) {
        console.error('Reproduced TypeError:', typeError);
        // Fail the test
        expect(typeError).toBeUndefined();
    } else {
        console.log('No TypeError found.');
    }

    // Log console for debugging
    console.log('Console output:', consoleMessages.join('\n'));
  });
});
