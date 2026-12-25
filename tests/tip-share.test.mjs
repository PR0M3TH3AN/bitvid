import { test } from "node:test";
import assert from "node:assert/strict";

import { PLATFORM_FEE_PERCENT } from "../config/instance-config.js";
import { getDefaultPlatformFeePercent } from "../js/payments/platformFee.js";
import { calculateZapShares } from "../js/payments/zapSharedState.js";

// bitvid's share of a tip is a decision, not a setting that may drift: an old
// branch merged in must not bring an old number back. The other tip tests read
// the number from the config, so only this one notices. Change it here only
// together with that decision. An instance with its own share changes it too.
test("bitvid's share of a tip is 8%, the creator's 92%", () => {
  assert.equal(PLATFORM_FEE_PERCENT, 8);
  assert.equal(getDefaultPlatformFeePercent(), 8);

  const { creatorShare, platformShare } = calculateZapShares(1000);
  assert.equal(creatorShare, 920);
  assert.equal(platformShare, 80);
});
