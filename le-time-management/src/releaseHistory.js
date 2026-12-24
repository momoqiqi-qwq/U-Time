// Compiled from every local changelog by dev/release-history-build.js.
// The module is still lazy-loaded when opening update history, and works offline.
import packedHistory from "virtual:utime-release-history";
import { unpackReleaseHistory } from "./releaseHistoryModel.js";

export const releaseHistory = unpackReleaseHistory(packedHistory);
