import { registerProvider } from "@flue/runtime";
import { flue } from "@flue/runtime/routing";
import { Hono } from "hono";
//#region src/app.ts
var opencodeProvider = {
	api: "openai",
	baseUrl: "https://opencode.ai/zen/v1"
};
registerProvider("opencode", process.env.OPENCODE_API_KEY ? {
	...opencodeProvider,
	apiKey: process.env.OPENCODE_API_KEY
} : opencodeProvider);
var app = new Hono();
app.route("/", flue());
//#endregion
export { app as default };

//# sourceMappingURL=app-BreI0IC5.js.map