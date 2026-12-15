import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { createChecker } from "../src/spell/checker";

const dir = `${process.cwd()}/node_modules/dictionary-en/`;
const checker = createChecker(readFileSync(`${dir}index.aff`, "utf8"), readFileSync(`${dir}index.dic`, "utf8"));

it("finds nothing to fix in ordinary prose", () => {
  const prose = `I want to write about the summer I spent in Maine. The light was different there, and every
morning the fog came off the water like smoke. We walked to the harbor and the boats were already out.
It's a kind of quiet you don't get in a city. My mother said I'd regret leaving, and maybe she was right,
but I think a person can only be homesick for so long before it turns into something else. Part A of the
plan was simple: get up at six, write for an hour, swim. Part B, I never figured out. Isn't that odd?
At an early age I learned to be on my own, so it's no surprise I'm good at it. Is it a good thing?
I am not so sure, as it is. Do it or else. He is at a loss. To be or not to be. Go on, then.`;
  expect(checker.findTypos(prose)).toEqual([]);
});
