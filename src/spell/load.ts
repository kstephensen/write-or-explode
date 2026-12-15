/**
 * Loads the English dictionary and builds a checker. Imported lazily, so the
 * dictionary (~0.5 MB) is only parsed when a draft is finished.
 */
import aff from "../../node_modules/dictionary-en/index.aff?raw";
import dic from "../../node_modules/dictionary-en/index.dic?raw";
import { createChecker, type Checker } from "./checker";
import { loadPersonalWords } from "../lib/storage";

export function loadChecker(): Checker {
  return createChecker(aff, dic, loadPersonalWords());
}
