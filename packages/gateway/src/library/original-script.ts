/** The one script that runs in a saved page's frame (OV3, D135): plain JavaScript, put in the page by the gateway with the response's nonce. */
export const FRAME_SCRIPT = `parent.postMessage({ om: 1, type: "ready" }, "*");`;
