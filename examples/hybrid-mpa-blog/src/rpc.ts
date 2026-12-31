import { createRPCClient } from "ttunlov:webapp/rpc";

import type ROUTER from "./router.ts";

export default createRPCClient<typeof ROUTER>("/rpc");
