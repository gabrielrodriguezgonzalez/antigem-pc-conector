import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { VERSION } from "../version.mjs";

const pkg = JSON.parse(
  fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);

test("version.mjs coincide con package.json", () => {
  assert.equal(VERSION, pkg.version);
});

test("la version es semver", () => {
  assert.match(VERSION, /^\d+\.\d+\.\d+$/);
});
