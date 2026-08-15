const { analyzeClassicScript } = require("./classicScriptTransformer");

function selectInternalIdentifier(sources, identifierNames, stem) {
  const sourceTexts = sources.map(String);
  let suffix = 0;
  while (
    identifierNames.has(`${stem}${suffix}`) ||
    sourceTexts.some((source) => source.includes(`${stem}${suffix}`))
  ) {
    suffix += 1;
  }
  return `${stem}${suffix}`;
}

function generateStartupGuard(scriptIdentity) {
  const marker = `__toUserscriptStarted_${
    scriptIdentity || "converted_extension"
  }`;
  return `
    const TO_USERSCRIPT_STARTUP_MARKER = ${JSON.stringify(marker)};
    const TO_USERSCRIPT_EXISTING_STARTUP_STATE =
      document[TO_USERSCRIPT_STARTUP_MARKER];
    if (
      TO_USERSCRIPT_EXISTING_STARTUP_STATE &&
      (TO_USERSCRIPT_EXISTING_STARTUP_STATE.state === "starting" ||
        TO_USERSCRIPT_EXISTING_STARTUP_STATE.state === "complete")
    ) {
      return;
    }
    const TO_USERSCRIPT_STARTUP_STATE =
      TO_USERSCRIPT_EXISTING_STARTUP_STATE &&
      typeof TO_USERSCRIPT_EXISTING_STARTUP_STATE === "object"
        ? TO_USERSCRIPT_EXISTING_STARTUP_STATE
        : { attempt: 0, state: "failed" };
    if (
      !Object.prototype.hasOwnProperty.call(
        document,
        TO_USERSCRIPT_STARTUP_MARKER,
      )
    ) {
      Object.defineProperty(document, TO_USERSCRIPT_STARTUP_MARKER, {
        value: TO_USERSCRIPT_STARTUP_STATE,
        configurable: false,
        enumerable: false,
        writable: false,
      });
    }
    TO_USERSCRIPT_STARTUP_STATE.attempt += 1;
    TO_USERSCRIPT_STARTUP_STATE.state = "starting";
    const TO_USERSCRIPT_STARTUP_WATCHDOG = setTimeout(() => {
      if (TO_USERSCRIPT_STARTUP_STATE.state === "starting") {
        TO_USERSCRIPT_STARTUP_STATE.state = "failed";
      }
    }, 30000);
  `;
}

function generateBackgroundExecutionLogic(
  backgroundJsContents = {},
  scriptName,
) {
  const scripts = Object.entries(backgroundJsContents);
  if (scripts.length === 0) return "";
  const sources = scripts.map(([, source]) => source);
  const analyzedScripts = scripts.map(([filePath, source]) => [
    filePath,
    analyzeClassicScript(source, filePath),
  ]);
  const identifierNames = new Set(
    analyzedScripts.flatMap(([, analysis]) => [...analysis.identifierNames]),
  );
  const logIdentifier = selectInternalIdentifier(
    sources,
    identifierNames,
    "__toUserscriptBackgroundLog_",
  );
  const errorIdentifier = selectInternalIdentifier(
    sources,
    identifierNames,
    "__toUserscriptBackgroundError_",
  );

  const executions = analyzedScripts
    .map(
      ([filePath, analysis]) => `try {
      ${logIdentifier}(${JSON.stringify(`Executing background file: ${filePath}`)});
      with (this) {
        // Background script file: ${JSON.stringify(filePath)}
        ${analysis.transformed}
      }
    } catch (error) {
      ${errorIdentifier}(${JSON.stringify(`Error executing background file: ${filePath}`)}, error);
    }`,
    )
    .join("\n;\n");

  return `
const START_BACKGROUND_SCRIPT = (async function(){
  const backgroundPolyfill = buildPolyfill({ isBackground: true });
  const scriptName = ${JSON.stringify(scriptName)};
  const debug = ${JSON.stringify(`[${scriptName}]`)};
  _log(debug + ' Executing background scripts...');

  function executeBackgroundScripts(${logIdentifier}, ${errorIdentifier}){
    ${executions}
  }

  await executeBackgroundScripts.call(
    backgroundPolyfill.globalThis || backgroundPolyfill,
    _log,
    typeof _error === "function"
      ? _error
      : (...args) => console.error(...args),
  );

  _log(debug + ' Background scripts execution complete.');
  return backgroundPolyfill;
});
// End background script environment
`;
}

function generateRegistrationDefinition(registration) {
  const metadata = {
    index: registration.index,
    matches: registration.matches,
    excludeMatches: registration.excludeMatches,
    includeGlobs: registration.includeGlobs,
    excludeGlobs: registration.excludeGlobs,
    allFrames: registration.allFrames,
    runAt: registration.runAt,
  };
  const scriptPaths = registration.scripts.map((script) => script.path);
  const stylePaths = registration.styles;
  const sources = registration.scripts.map((script) => script.content);
  const analyzedScripts = registration.scripts.map((script) => ({
    ...script,
    analysis: analyzeClassicScript(script.content, script.path),
  }));
  const identifierNames = new Set(
    analyzedScripts.flatMap((script) => [...script.analysis.identifierNames]),
  );
  const logIdentifier = selectInternalIdentifier(
    sources,
    identifierNames,
    "__toUserscriptContentLog_",
  );
  const errorIdentifier = selectInternalIdentifier(
    sources,
    identifierNames,
    "__toUserscriptContentError_",
  );
  const scriptExecutions = analyzedScripts
    .map(
      (script) =>
        `try {
          ${logIdentifier}(${JSON.stringify(`Executing content-script file: ${script.path}`)});
          with (this) {
            // Content script file: ${JSON.stringify(script.path)}
            ${script.analysis.transformed}
          }
        } catch (error) {
          ${errorIdentifier}(${JSON.stringify(`Error executing content-script file: ${script.path}`)}, error);
        }`,
    )
    // Manifest files are separate classic-script parse units. An explicit
    // empty-statement boundary prevents a trailing expression in one file
    // from consuming a leading `(` or `[` in the next file.
    .join("\n;\n");

  return `{
    ...${JSON.stringify(metadata)},
    async execute(globalThis, extensionCssData) {
      const { window } = globalThis;
      const stylePaths = ${JSON.stringify(stylePaths)};

      for (const cssPath of stylePaths) {
        try {
          if (Object.prototype.hasOwnProperty.call(extensionCssData, cssPath)) {
            _log(\`Injecting content-script CSS: \${cssPath}\`);
            let isTopFrame = false;
            try {
              isTopFrame = window.top === window;
            } catch {
              isTopFrame = false;
            }
            if (isTopFrame && typeof _addStyle === "function") {
              try {
                await _addStyle(extensionCssData[cssPath]);
                continue;
              } catch (error) {
                _warn(\`GM.addStyle failed for \${cssPath}; using a page style element.\`, error);
              }
            }
            const style = document.createElement("style");
            style.textContent = extensionCssData[cssPath];
            (document.head || document.documentElement).appendChild(style);
          } else {
            _error(\`Content-script CSS was not found: \${cssPath}\`);
          }
        } catch (error) {
          _error(\`Failed to inject content-script CSS: \${cssPath}\`, error);
        }
      }

      const scriptPaths = ${JSON.stringify(scriptPaths)};
      if (scriptPaths.length === 0) return;
      _log(\`Executing content-script JS: \${scriptPaths.join(", ")}\`);

      function executeContentScriptFiles(
        ${logIdentifier},
        ${errorIdentifier},
      ) {
        ${scriptExecutions}
      }
      executeContentScriptFiles.call(
        globalThis.globalThis || globalThis,
        _log,
        _error,
      );
    },
  }`;
}

/**
 * Generates the content-script selector and phase scheduler embedded in the
 * final userscript. Registrations stay independent so URL/frame filters and
 * run_at apply only to their own ordered JS and CSS files.
 *
 * @param {Array<object>} registrations Ordered content-script registrations.
 * @param {string} scriptName Name used in diagnostics.
 * @returns {string} JavaScript source for the generated runtime.
 */
function generateCombinedExecutionLogic(registrations, scriptName) {
  const registrationDefinitions = registrations
    .map(generateRegistrationDefinition)
    .join(",\n");

  return `
const CONTENT_SCRIPT_OWNER_NAME = ${JSON.stringify(scriptName)};
const CONTENT_SCRIPT_REGISTRATIONS = [
${registrationDefinitions}
];

function _reportInvalidContentScriptFilter(registration, key, value) {
  const manifestKey = {
    matches: "matches",
    excludeMatches: "exclude_matches",
    includeGlobs: "include_globs",
    excludeGlobs: "exclude_globs",
  }[key] || key;
  _error(
    \`Invalid \${manifestKey} in content_scripts[\${registration.index}] for \${CONTENT_SCRIPT_OWNER_NAME}:\`,
    value,
  );
}

function _compileContentScriptMatchPatterns(registration, key, required) {
  const patterns = registration[key];
  if (!Array.isArray(patterns) || (required && patterns.length === 0)) {
    _reportInvalidContentScriptFilter(registration, key, patterns);
    return null;
  }

  const compiled = [];
  for (const pattern of patterns) {
    if (typeof pattern !== "string") {
      _reportInvalidContentScriptFilter(registration, key, pattern);
      return null;
    }

    try {
      const source = convertMatchPatternToRegExpString(pattern);
      if (source === "(?!)") {
        _reportInvalidContentScriptFilter(registration, key, pattern);
        return null;
      }
      compiled.push(new RegExp(source));
    } catch (error) {
      _reportInvalidContentScriptFilter(registration, key, pattern);
      _error("Failed to compile content-script match pattern", error);
      return null;
    }
  }
  return compiled;
}

function _contentScriptGlobToRegExp(glob) {
  if (
    typeof glob !== "string" ||
    /[\\u0000-\\u001f\\u007f]/.test(glob)
  ) {
    return null;
  }

  let source = "^";
  const specialCharacters = "\\\\^$.*+?()[]{}|/";
  for (const character of glob) {
    if (character === "*") {
      source += "[\\\\s\\\\S]*";
    } else if (character === "?") {
      source += "[\\\\s\\\\S]";
    } else {
      source += specialCharacters.includes(character)
        ? "\\\\" + character
        : character;
    }
  }
  source += "$";

  try {
    return new RegExp(source);
  } catch {
    return null;
  }
}

function _compileContentScriptGlobs(registration, key) {
  const globs = registration[key];
  if (!Array.isArray(globs)) {
    _reportInvalidContentScriptFilter(registration, key, globs);
    return null;
  }

  const compiled = [];
  for (const glob of globs) {
    const regex = _contentScriptGlobToRegExp(glob);
    if (!regex) {
      _reportInvalidContentScriptFilter(registration, key, glob);
      return null;
    }
    compiled.push(regex);
  }
  return compiled;
}

function selectContentScriptRegistrations(currentUrl, isTopFrame = true) {
  const selected = [];

  for (const registration of CONTENT_SCRIPT_REGISTRATIONS) {
    const matches = _compileContentScriptMatchPatterns(
      registration,
      "matches",
      true,
    );
    const excludeMatches = _compileContentScriptMatchPatterns(
      registration,
      "excludeMatches",
      false,
    );
    const includeGlobs = _compileContentScriptGlobs(
      registration,
      "includeGlobs",
    );
    const excludeGlobs = _compileContentScriptGlobs(
      registration,
      "excludeGlobs",
    );

    // A malformed filter invalidates the complete registration. Silently
    // ignoring it could broaden where extension code executes.
    if (!matches || !excludeMatches || !includeGlobs || !excludeGlobs) {
      continue;
    }
    if (!isTopFrame && !registration.allFrames) continue;
    if (!matches.some((regex) => regex.test(currentUrl))) continue;
    if (excludeMatches.some((regex) => regex.test(currentUrl))) continue;
    if (
      includeGlobs.length > 0 &&
      !includeGlobs.some((regex) => regex.test(currentUrl))
    ) {
      continue;
    }
    if (excludeGlobs.some((regex) => regex.test(currentUrl))) continue;

    selected.push(registration);
  }

  return selected;
}

function _waitForContentScriptDocumentEnd() {
  if (typeof document === "undefined" || document.readyState !== "loading") {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    document.addEventListener("DOMContentLoaded", resolve, { once: true });
  });
}

function _waitForContentScriptDocumentIdle() {
  if (
    typeof window !== "undefined" &&
    typeof window.requestIdleCallback === "function"
  ) {
    return new Promise((resolve) => {
      window.requestIdleCallback(resolve, { timeout: 2000 });
    });
  }

  return new Promise((resolve) => setTimeout(resolve, 50));
}

async function _executeContentScriptPhase(
  phase,
  registrations,
  globalThis,
  extensionCssData,
) {
  for (const registration of registrations) {
    if (registration.runAt !== phase) continue;
    _log(
      \`Executing content_scripts[\${registration.index}] at \${phase}\`,
    );
    await registration.execute.call(
      globalThis.globalThis || globalThis,
      globalThis,
      extensionCssData,
    );
  }
}

async function executeAllScripts(
  globalThis,
  extensionCssData,
  registrations,
) {
  if (typeof document === "undefined") return 0;

  const selectedRegistrations = Array.isArray(registrations)
    ? registrations
    : [];

  await _executeContentScriptPhase(
    "document-start",
    selectedRegistrations,
    globalThis,
    extensionCssData,
  );

  const hasDocumentEnd = selectedRegistrations.some(
    (registration) => registration.runAt === "document-end",
  );
  const hasDocumentIdle = selectedRegistrations.some(
    (registration) => registration.runAt === "document-idle",
  );

  if (hasDocumentEnd || hasDocumentIdle) {
    await _waitForContentScriptDocumentEnd();
  }

  if (hasDocumentEnd) {
    await _executeContentScriptPhase(
      "document-end",
      selectedRegistrations,
      globalThis,
      extensionCssData,
    );
  }

  if (hasDocumentIdle) {
    await _waitForContentScriptDocumentIdle();
    await _executeContentScriptPhase(
      "document-idle",
      selectedRegistrations,
      globalThis,
      extensionCssData,
    );
  }

  return selectedRegistrations.length;
}`;
}

module.exports = {
  generateBackgroundExecutionLogic,
  generateCombinedExecutionLogic,
  generateStartupGuard,
};
