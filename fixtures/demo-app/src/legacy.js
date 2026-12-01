// Legacy integration — kept ugly on purpose (TimeCop demo fixture).
const moment = require("moment");

function legacyWindow(start) {
  // T008 — moment is in maintenance mode; its own docs say do not use it.
  const m = moment(start);
  // T006 — malformed IANA name: a space where an underscore belongs.
  const zone = "america/new york";
  return m.tz(zone).format();
}

module.exports = { legacyWindow };
