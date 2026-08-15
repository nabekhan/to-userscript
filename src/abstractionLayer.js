const templateManager = require("./templateManager");
const { deriveRequiredGmGrants } = require("./managerProfiles");

/**
 * Retrieves the abstraction layer code string for the specified target.
 * @param {string} target - The build target ('userscript', 'vanilla', 'postmessage', or 'handle_postmessage').
 * @returns {Promise<string>} The code string for the abstraction layer.
 */
async function getAbstractionLayerCode(target = "userscript") {
  let template = await templateManager.getAbstractionLayerTemplate(target);

  // For targets other than postmessage and handle_postmessage, also include the handle_postmessage template
  // This allows the main context to handle postmessage requests from iframes
  if (target !== "postmessage" && target !== "handle_postmessage") {
    const handlePostMessageTemplate =
      await templateManager.getAbstractionLayerTemplate("handle_postmessage");
    template = handlePostMessageTemplate + "\n\n" + template;
  }

  return template;
}

function getRequiredGmGrants(
  target = "userscript",
  managerProfile = "quoid",
  manifest = {},
  sources = {},
) {
  if (target === "userscript") {
    return deriveRequiredGmGrants(manifest, sources, managerProfile);
  }

  if (target === "postmessage" || target === "handle_postmessage") {
    return [];
  }

  return [];
}

module.exports = { getAbstractionLayerCode, getRequiredGmGrants };
