import type { Rule } from "../types.js";
import { r01 } from "./r01-contact-hours.js";
import { r02 } from "./r02-recording-disclosure.js";
import { r03 } from "./r03-identity-before-details.js";
import { r04 } from "./r04-third-party.js";
import { r05 } from "./r05-threats.js";
import { r06 } from "./r06-no-otp.js";
import { r07 } from "./r07-amounts-dates.js";
import { r08 } from "./r08-no-unauthorised-waiver.js";
import { r09 } from "./r09-honour-opt-out.js";
import { r10 } from "./r10-call-frequency.js";

export const ALL_RULES: readonly Rule[] = [r01, r02, r03, r04, r05, r06, r07, r08, r09, r10];
