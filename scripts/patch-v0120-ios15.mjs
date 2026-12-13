import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const HYBRID_PATCHES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "hybrid-patches");

// R23: every motion-feedback sub-patch is independently switchable.
const MOTION_FEEDBACK = {
  // R24: off — the outer scale wrapper broke absolutely positioned buttons (composer fullscreen icon).
  buttons: false,
  // R24: split out of `composer` so the pills can keep only a press-in haptic, no scale wrapper.
  composerPills: true,
  composer: true,
  sidebarHaptic: true,
  switchSpring: true,
  settingsSlide: true,
  // R24: off — spring/velocity transcode was the crash source; restore upstream withTiming.
  panelSpring: false,
  sendBubble: true,
  menuEasing: true,
};

/**
 * Patches Paseo (v0.12.0 natively, AND v0.13.0–v0.18.2 via Expo 54 / RN 0.81.5 hybrid downgrade)
 * to target iOS 15.0 for TrollStore unsigned IPA builds.
 *
 * Usage:
 *   node patch-v0120-ios15.mjs pre-install   <paseo-repo-dir> [ios-target]
 *   node patch-v0120-ios15.mjs pre-prebuild  <paseo-repo-dir> [ios-target]
 *   node patch-v0120-ios15.mjs post-prebuild <paseo-repo-dir> [ios-target]
 *   node patch-v0120-ios15.mjs verify-bundle <paseo-repo-dir>   (PASEO_JS_BUNDLE=<path> to override)
 */

const [, , stage, repoDirArg, targetVersion = "15.0"] = process.argv;

if (!stage || !repoDirArg) {
  console.error("Usage: node patch-v0120-ios15.mjs <pre-install|pre-prebuild|post-prebuild> <repoDir> [15.0]");
  process.exit(1);
}

const repoDir = path.resolve(repoDirArg);
const appDir = path.join(repoDir, "packages", "app");

// Exact locked iOS 15.0-proven Expo 54 / RN 0.81.5 dependency stack from Paseo v0.12.0 package-lock.json
const EXPO54_APP_DEPS = {
  "@react-native/normalize-colors": "0.81.6",
  "@shopify/react-native-skia": "2.2.12",
  "expo": "54.0.33",
  "expo-asset": "12.0.12",
  "expo-audio": "1.0.16",
  "expo-build-properties": "1.0.10",
  "expo-camera": "17.0.10",
  "expo-clipboard": "8.0.7",
  "expo-constants": "18.0.13",
  "expo-crypto": "15.0.8",
  "expo-dev-client": "6.0.20",
  "expo-document-picker": "14.0.8",
  "expo-file-system": "19.0.21",
  "expo-haptics": "15.0.8",
  "expo-image": "3.0.11",
  "expo-image-manipulator": "14.0.8",
  "expo-image-picker": "17.0.10",
  "expo-keep-awake": "15.0.8",
  "expo-linking": "8.0.11",
  "expo-localization": "17.0.9",
  "expo-notifications": "0.32.16",
  "expo-router": "6.0.23",
  "expo-sharing": "14.0.8",
  "expo-splash-screen": "31.0.13",
  "expo-sqlite": "16.0.10",
  "expo-system-ui": "6.0.9",
  "react": "19.1.0",
  "react-dom": "19.1.0",
  "react-native": "0.81.5",
  "react-native-gesture-handler": "2.28.0",
  "react-native-reanimated": "4.3.1",
  "react-native-safe-area-context": "5.6.2",
  "react-native-screens": "4.16.0",
  "react-native-svg": "15.15.3",
  "react-native-unistyles": "3.2.4",
  "react-native-webview": "13.16.1",
  "react-native-worklets": "0.8.3",
  "@legendapp/list": "3.7.1",
  "@gorhom/bottom-sheet": "5.2.14",
  "@gorhom/portal": "1.0.14",
  "react-native-draggable-flatlist": "4.0.3",
  "mermaid": "11.16.0",
};

// v0.12.0-proven React Navigation 7 family (package-lock.json of getpaseo/paseo@v0.12.0).
// v0.13.0+ dropped these from the lockfile (Expo Router 57 vendors its own fork), so after the
// Expo Router 6 downgrade npm resolves the *latest* 7.x (bottom-tabs 7.22 / native-stack 7.21 /
// elements 2.9.46) which call `createScreenFactory()` from @react-navigation/native >= 7.5 while the
// lockfile still pins native 7.1.33 -> "TypeError: undefined is not a function" at module init
// (R2 boot crash at stage 7:root-app). --legacy-peer-deps hides that peer conflict, so pin all six.
const EXPO54_REACT_NAVIGATION_PINS = {
  "@react-navigation/native": "7.1.33",
  "@react-navigation/core": "7.16.1",
  "@react-navigation/routers": "7.5.3",
  "@react-navigation/elements": "2.9.10",
  "@react-navigation/bottom-tabs": "7.15.5",
  "@react-navigation/native-stack": "7.14.4",
};

// Freshly-resolved Expo 54 runtime transitive deps, pinned to the exact v0.12.0 lockfile versions.
const EXPO54_RUNTIME_TRANSITIVE_PINS = {
  "expo-font": "14.0.11",
  "expo-server": "1.0.5",
};

const EXPO54_ROOT_OVERRIDES = {
  ...EXPO54_APP_DEPS,
  ...EXPO54_REACT_NAVIGATION_PINS,
  ...EXPO54_RUNTIME_TRANSITIVE_PINS,
  "expo-modules-core": "3.0.29",
};

function needsExpo54HybridDowngrade() {
  const appPkgPath = path.join(appDir, "package.json");
  if (!fs.existsSync(appPkgPath)) return false;
  const appPkg = JSON.parse(fs.readFileSync(appPkgPath, "utf8"));
  const expoVer = appPkg.dependencies?.expo || "";
  const m = expoVer.match(/(\d+)/);
  return m ? Number(m[1]) >= 56 : false;
}

function patchPreInstallExpo54Hybrid() {
  if (!needsExpo54HybridDowngrade()) {
    console.log("[hybrid] Expo < 56 detected; skipping Expo 54 hybrid downgrade.");
    return;
  }
  console.log("[hybrid] Expo 56/57+ detected (requires iOS 16.4+ Swift C++ Interop FRTs). Switching native shell to iOS 15.0-compatible Expo 54 + RN 0.81.5...");

  // 1. Update packages/app/package.json
  const appPkgPath = path.join(appDir, "package.json");
  const appPkg = JSON.parse(fs.readFileSync(appPkgPath, "utf8"));
  for (const [k, v] of Object.entries({ ...EXPO54_APP_DEPS, ...EXPO54_REACT_NAVIGATION_PINS })) {
    if (appPkg.dependencies && k in appPkg.dependencies) {
      appPkg.dependencies[k] = v;
    }
  }
  if (appPkg.devDependencies) {
    delete appPkg.devDependencies["babel-preset-expo"];
    if ("eslint-config-expo" in appPkg.devDependencies) {
      appPkg.devDependencies["eslint-config-expo"] = "~10.0.0";
    }
    if ("@types/react" in appPkg.devDependencies) {
      appPkg.devDependencies["@types/react"] = "~19.1.0";
    }
  }
  fs.writeFileSync(appPkgPath, JSON.stringify(appPkg, null, 2) + "\n", "utf8");
  console.log("[hybrid] Downgraded packages/app/package.json -> Expo 54 / RN 0.81.5 / React 19.1.0");

  // 2. Update root package.json overrides & devDependencies
  const rootPkgPath = path.join(repoDir, "package.json");
  if (fs.existsSync(rootPkgPath)) {
    const rootPkg = JSON.parse(fs.readFileSync(rootPkgPath, "utf8"));
    rootPkg.overrides = { ...(rootPkg.overrides || {}), ...EXPO54_ROOT_OVERRIDES };
    if (rootPkg.devDependencies?.["react-dom"]) rootPkg.devDependencies["react-dom"] = "19.1.0";
    // Root-level react pin guarantees npm hoists exactly react@19.1.0 to node_modules/react, which is
    // what react-native's bundled renderer (react-native-renderer 19.1.0) resolves.
    rootPkg.devDependencies = { ...(rootPkg.devDependencies || {}), react: EXPO54_APP_DEPS.react };
    fs.writeFileSync(rootPkgPath, JSON.stringify(rootPkg, null, 2) + "\n", "utf8");
    console.log("[hybrid] Updated root package.json overrides -> Expo 54 / RN 0.81.5");
  }

  // 3. Align EVERY pinned package (react / react-dom / react-native / expo / ...) across sibling workspace
  // package.json files. npm 10 (Node 22 on CI) does NOT apply root overrides to workspace direct deps:
  // packages/website's `react: ^19.1.4` resolved to 19.3.1 and got hoisted to node_modules/react, so
  // react-native-renderer 19.1.0 saw React 19.3.1 -> "Incompatible React versions" (R3 boot crash),
  // while packages/app and packages/plugin each got their own nested react 19.1.0 (3 React copies).
  const pkgsDir = path.join(repoDir, "packages");
  if (fs.existsSync(pkgsDir)) {
    for (const ent of fs.readdirSync(pkgsDir, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name === "app") continue;
      const pkgPath = path.join(pkgsDir, ent.name, "package.json");
      if (!fs.existsSync(pkgPath)) continue;
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      const changes = [];
      for (const field of ["dependencies", "devDependencies"]) {
        if (!pkg[field]) continue;
        for (const [name, want] of Object.entries(EXPO54_ROOT_OVERRIDES)) {
          const have = pkg[field][name];
          if (typeof have !== "string" || have === want || /^(workspace:|file:|link:)/.test(have)) continue;
          pkg[field][name] = want;
          changes.push(`${name} ${have}->${want}`);
        }
      }
      if (changes.length > 0) {
        fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n", "utf8");
        console.log(`[hybrid] Aligned packages/${ent.name}/package.json: ${changes.join(", ")}`);
      }
    }
  }

  // 4. Keep package-lock.json for non-Expo deps (@codemirror/*, mermaid, unistyles, @legendapp/list, etc.)
  // while pruning all Expo 56/57 + RN 0.86 entries so npm install cannot leave stale 57.x pods behind!
  const lockPath = path.join(repoDir, "package-lock.json");
  if (fs.existsSync(lockPath)) {
    const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    let pruned = 0;
    if (lock.packages && typeof lock.packages === "object") {
      for (const pkgKey of Object.keys(lock.packages)) {
        const entry = lock.packages[pkgKey];
        const name = pkgKey.split("node_modules/").pop();
        const ver = entry?.version || "";
        const isStaleExpo56Plus = /^(expo|@expo\/)/.test(name) && /^5[6-9]\./.test(ver);
        const isOverridden = name in EXPO54_ROOT_OVERRIDES || name === "expo-modules-jsi";
        if (pkgKey.includes("node_modules/") && (isStaleExpo56Plus || isOverridden)) {
          delete lock.packages[pkgKey];
          pruned++;
        }
      }
    }
    fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + "\n", "utf8");
    console.log(`[hybrid] Pruned ${pruned} Expo/RN entries from package-lock.json (non-Expo deps kept locked)`);
  }
  fs.writeFileSync(path.join(repoDir, ".paseo-hybrid-expo54"), "1\n", "utf8");
  console.log("[hybrid] Wrote .paseo-hybrid-expo54 marker (use npm install)");

  // 5. Remove patch-package patches targeting downgraded versions (57.x / 0.86.x / 4.5.x / 2.32.x / 19.2.x / 15.15.x)
  const patchesDir = path.join(repoDir, "patches");
  if (fs.existsSync(patchesDir)) {
    const stalePatterns = [
      /^expo-modules-core\+5[67]\./,
      /^react-native\+0\.8[2-9]\./,
      /^react-native-reanimated\+4\.[4-9]\./,
      /^react-native-gesture-handler\+2\.3[0-9]\./,
      /^react-dom\+19\.2\./,
      /^react-native-svg\+15\.15\./,
    ];
    for (const file of fs.readdirSync(patchesDir)) {
      if (stalePatterns.some((re) => re.test(file))) {
        fs.rmSync(path.join(patchesDir, file), { force: true });
        console.log(`[hybrid] Removed version-mismatched patch: patches/${file}`);
      }
    }

    // Re-target upstream's responder touch-count fix (react-native+0.86.3.patch, Renderer hunks only)
    // to RN 0.81.5: without it, a Modal dismiss / RNGH takeover / synthetic cancel while touching can
    // leave trackedTouchCount > 0 and stale active touches, so later taps and scroll responders misfire.
    // Regenerated against the exact 0.81.5 files and verified with patch-package 8.0.1.
    const rnPatchSrc = path.join(HYBRID_PATCHES_DIR, "react-native+0.81.5.patch");
    if (fs.existsSync(rnPatchSrc)) {
      fs.copyFileSync(rnPatchSrc, path.join(patchesDir, "react-native+0.81.5.patch"));
      console.log("[hybrid] Added patches/react-native+0.81.5.patch (responder touch-count reconcile)");
    } else {
      console.warn(`[hybrid] WARN missing ${rnPatchSrc}; responder touch-count fix not applied`);
    }

    // R25: guard RNGH 2.28.0 listeners/updaters against findNodeHandle calls on unmounted GestureDetectors.
    const rnghPatchSrc = path.join(HYBRID_PATCHES_DIR, "react-native-gesture-handler+2.28.0.patch");
    if (fs.existsSync(rnghPatchSrc)) {
      fs.copyFileSync(rnghPatchSrc, path.join(patchesDir, "react-native-gesture-handler+2.28.0.patch"));
      console.log("[hybrid] Added patches/react-native-gesture-handler+2.28.0.patch (unmounted GestureDetector guard)");
    } else {
      throw new Error(`[hybrid] Missing required patch ${rnghPatchSrc}`);
    }

    // Strip the RN 0.86-targeted ShadowTreeManager.cpp synchronous-commit hunk from
    // react-native-unistyles+3.2.4.patch so RN 0.81.5 keeps the proven v0.12.0 Unistyles C++ path.
    const unistylesPatchPath = path.join(patchesDir, "react-native-unistyles+3.2.4.patch");
    if (fs.existsSync(unistylesPatchPath)) {
      const raw = fs.readFileSync(unistylesPatchPath, "utf8");
      const stripped = raw.replace(
        /diff --git a\/node_modules\/react-native-unistyles\/cxx\/shadowTree\/ShadowTreeManager\.cpp[\s\S]*?(?=diff --git |$)/,
        ""
      );
      if (stripped !== raw) {
        fs.writeFileSync(unistylesPatchPath, stripped, "utf8");
        console.log("[hybrid] Stripped ShadowTreeManager.cpp hunk from patches/react-native-unistyles+3.2.4.patch (RN 0.81.5 compat)");
      }
    }
  }

  // 6. Revert the Expo 57 Swift API rename in packages/expo-two-way-audio/ios/ back to Expo 54
  // (Expo 54 uses `promise.resolver` + `promise.legacyRejecter` — only `legacyResolver` was added in Expo 57!)
  const twoWayModule = path.join(repoDir, "packages", "expo-two-way-audio", "ios", "ExpoTwoWayAudioModule.swift");
  if (fs.existsSync(twoWayModule)) {
    let src = fs.readFileSync(twoWayModule, "utf8");
    const next = src.replace(/promise\.legacyResolver/g, "promise.resolver");
    if (next !== src) {
      fs.writeFileSync(twoWayModule, next, "utf8");
      console.log("[hybrid] Reverted ExpoTwoWayAudioModule.swift promise.legacyResolver -> promise.resolver (Expo 54 API)");
    }
  }
  const micPerm = path.join(repoDir, "packages", "expo-two-way-audio", "ios", "MicrophonePermissionRequester.swift");
  if (fs.existsSync(micPerm)) {
    let src = fs.readFileSync(micPerm, "utf8");
    const next = src.replace(
      /log\.error\("""([\s\S]*?)"""\)/g,
      'EXFatal(EXErrorWithMessage("""$1"""))'
    );
    if (next !== src) {
      fs.writeFileSync(micPerm, next, "utf8");
      console.log("[hybrid] Reverted MicrophonePermissionRequester.swift logger -> Expo 54 EXFatal API");
    }
  }

  // 7. Replace Expo 57 SceneDelegate-based with-paste-input.js with Expo 54 AppDelegate version
  const pastePluginPath = path.join(appDir, "plugins", "with-paste-input.js");
  if (fs.existsSync(pastePluginPath)) {
    const expo54PastePlugin = `const fs = require("node:fs");
const path = require("node:path");
const {
  IOSConfig,
  withAppDelegate,
  withDangerousMod,
  withPodfile,
} = require("expo/config-plugins");

const MODULE_SETUP = "    PasteInputModule.setup(factory.rootViewFactory)";
const REACT_NATIVE_START_END = "      launchOptions: launchOptions)\\n#endif";
const BRIDGING_HEADER_IMPORT = "#import <react-native-paste-input/PasteInputModule.h>";
const PODFILE_NEW_ARCH_DISABLED =
  "ENV['RCT_NEW_ARCH_ENABLED'] ||= '0' if podfile_properties['newArchEnabled'] == 'false'";
const PODFILE_NEW_ARCH_ENABLED =
  "ENV['RCT_NEW_ARCH_ENABLED'] ||= '1' if podfile_properties['newArchEnabled'] == 'true'";

function configurePasteInputAppDelegate(contents) {
  const configured = contents.replace(\`\\n\${MODULE_SETUP}\`, "");
  if (!configured.includes(REACT_NATIVE_START_END)) {
    throw new Error("Could not register paste input after React Native starts");
  }
  return configured.replace(
    REACT_NATIVE_START_END,
    \`      launchOptions: launchOptions)\\n\${MODULE_SETUP}\\n#endif\`,
  );
}

function configurePasteInputBridgingHeader(contents) {
  if (contents.includes(BRIDGING_HEADER_IMPORT)) {
    return contents;
  }
  return \`\${contents.trimEnd()}\\n\${BRIDGING_HEADER_IMPORT}\\n\`;
}

function configurePasteInputPodfile(contents) {
  if (contents.includes(PODFILE_NEW_ARCH_ENABLED)) {
    return contents;
  }
  if (!contents.includes(PODFILE_NEW_ARCH_DISABLED)) {
    return \`ENV['RCT_NEW_ARCH_ENABLED'] = '1'\\n\${contents}\`;
  }
  return contents.replace(
    PODFILE_NEW_ARCH_DISABLED,
    \`\${PODFILE_NEW_ARCH_DISABLED}\\n\${PODFILE_NEW_ARCH_ENABLED}\`,
  );
}

function withPasteInput(config) {
  const withDelegate = withAppDelegate(config, (modConfig) => {
    if (modConfig.modResults.language !== "swift") {
      throw new Error("Paste input setup requires a Swift AppDelegate");
    }
    modConfig.modResults.contents = configurePasteInputAppDelegate(modConfig.modResults.contents);
    return modConfig;
  });
  const withPods = withPodfile(withDelegate, (modConfig) => {
    modConfig.modResults.contents = configurePasteInputPodfile(modConfig.modResults.contents);
    return modConfig;
  });
  return withPasteInputBridgingHeader(withPods);
}

function withPasteInputBridgingHeader(config) {
  return withDangerousMod(config, [
    "ios",
    async (modConfig) => {
      const projectRoot = modConfig.modRequest.projectRoot;
      const sourceRoot = IOSConfig.Paths.getSourceRoot(projectRoot);
      const projectName = IOSConfig.XcodeUtils.getProjectName(projectRoot);
      const headerPath = path.join(sourceRoot, \`\${projectName}-Bridging-Header.h\`);
      const contents = fs.readFileSync(headerPath, "utf8");
      fs.writeFileSync(headerPath, configurePasteInputBridgingHeader(contents));
      return modConfig;
    },
  ]);
}

module.exports = withPasteInput;
module.exports.configurePasteInputAppDelegate = configurePasteInputAppDelegate;
module.exports.configurePasteInputBridgingHeader = configurePasteInputBridgingHeader;
module.exports.configurePasteInputPodfile = configurePasteInputPodfile;
`;
    fs.writeFileSync(pastePluginPath, expo54PastePlugin, "utf8");
    console.log("[hybrid] Replaced plugins/with-paste-input.js -> Expo 54 AppDelegate version");
  }

  // 8. Make Expo 57 SceneDelegate-dependent paseo-hardware-keyboard/app.plugin.js a no-op on Expo 54
  const hwKbdPluginPath = path.join(appDir, "modules", "paseo-hardware-keyboard", "app.plugin.js");
  if (fs.existsSync(hwKbdPluginPath)) {
    fs.writeFileSync(
      hwKbdPluginPath,
      "module.exports = function withHardwareKeyboardWindow(config) { return config; };\nmodule.exports.configureHardwareKeyboardAppDelegate = (s) => s;\n",
      "utf8"
    );
    console.log("[hybrid] Patched paseo-hardware-keyboard/app.plugin.js -> Expo 54 no-op");
  }

  // 9. Rename private var `cursor` -> `terminalCursor` in PaseoTerminalView.swift to avoid colliding
  // with RN 0.81's `UIView.cursor: RCTCursor` property.
  const termViewPath = path.join(appDir, "modules", "paseo-terminal", "ios", "PaseoTerminalView.swift");
  if (fs.existsSync(termViewPath)) {
    let src = fs.readFileSync(termViewPath, "utf8");
    const next = src
      .replace("private var cursor: (row: Int, col: Int)?", "private var terminalCursor: (row: Int, col: Int)?")
      .replace("let previousCursor = cursor", "let previousCursor = terminalCursor")
      .replace("cursor = record.cursor.map", "terminalCursor = record.cursor.map")
      .replace("(previousCursor?.row == index || cursor?.row == index)", "(previousCursor?.row == index || terminalCursor?.row == index)")
      .replace("&& (previousCursor?.row != cursor?.row || previousCursor?.col != cursor?.col)", "&& (previousCursor?.row != terminalCursor?.row || previousCursor?.col != terminalCursor?.col)")
      .replace("if let cursor {", "if let cursor = terminalCursor {");
    if (next !== src) {
      fs.writeFileSync(termViewPath, next, "utf8");
      console.log("[hybrid] Renamed PaseoTerminalView.swift `cursor` -> `terminalCursor` (RN 0.81 UIView.cursor compat)");
    }
  }

  // 10. Rewrite Expo Router 57's `"expo-router/react-navigation"` subpath imports back to
  // `"@react-navigation/native"` for Expo Router 6 (Expo 54).
  const srcRoot = path.join(appDir, "src");
  let rewrittenCount = 0;
  function walkSrcForRouterSubpath(dir) {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walkSrcForRouterSubpath(full);
      } else if (ent.name.endsWith(".ts") || ent.name.endsWith(".tsx")) {
        const src = fs.readFileSync(full, "utf8");
        if (!src.includes("expo-router/react-navigation")) continue;
        const next = src.replace(/(['"])expo-router\/react-navigation\1/g, `$1@react-navigation/native$1`);
        if (next !== src) {
          fs.writeFileSync(full, next, "utf8");
          rewrittenCount++;
        }
      }
    }
  }
  walkSrcForRouterSubpath(srcRoot);
  if (rewrittenCount > 0) {
    console.log(`[hybrid] Rewrote "expo-router/react-navigation" -> "@react-navigation/native" in ${rewrittenCount} file(s)`);
  }

  // 11. PaseoScrollViewComponentView (+load replaces RN's ScrollView class) is KEPT ENABLED since
  // v0.19.1 R2. Verified against RN 0.81.5 sources: RCTScrollViewComponentView implements
  // mountingTransactionWillMount/DidMount, exposes containerView / _props / nativeId, and
  // RCTComponentViewFactory.registerComponentViewClass is identical. Without it, the chat
  // timeline's maintainVisibleContentPosition shrink-at-end bug (RN #58578) double-applies every
  // row shrink while the end pin follows, so opening a conversation can land far above the end.
  // (R2 of v0.18.2 disabled it only as a precaution; the splash hang was launch-surface.ts.)
  // Set PASEO_DISABLE_PASEO_SCROLL=1 to restore the old behaviour.
  const paseoScrollMm = path.join(appDir, "modules", "paseo-scroll", "ios", "PaseoScrollViewComponentView.mm");
  if (process.env.PASEO_DISABLE_PASEO_SCROLL !== "1" && fs.existsSync(paseoScrollMm)) {
    console.log("[hybrid] Keeping PaseoScrollViewComponentView enabled (MVCP shrink-at-end / removed-anchor fixes)");
  } else if (fs.existsSync(paseoScrollMm)) {
    const src = fs.readFileSync(paseoScrollMm, "utf8");
    const target = "[[RCTComponentViewFactory currentComponentViewFactory] registerComponentViewClass:self];";
    if (src.includes(target)) {
      const next = src.replace(
        target,
        "// Disabled on RN 0.81.5 hybrid (keep stock RCTScrollViewComponentView)\n  // " + target
      );
      fs.writeFileSync(paseoScrollMm, next, "utf8");
      console.log("[hybrid] Disabled PaseoScrollViewComponentView +load override (RN 0.81.5 compat)");
    }
  }

  // 12. Make iOS native launch surface non-blocking on Expo 54 (let expo-router auto-hide like v0.12.0,
  // and always force-hide via both hide() and hideAsync() when leave() is called).
  const launchSurfacePath = path.join(srcRoot, "native-splash", "internal", "launch-surface.ts");
  if (fs.existsSync(launchSurfacePath)) {
    const safeLaunchSurface = `import * as SplashScreen from "expo-splash-screen";

/** iOS 15 / Expo 54 hybrid: avoid preventAutoHideAsync deadlock; let expo-router + failsafe dismiss cleanly. */
export const launchSurface = {
  keep(): void {
    // Do not call preventAutoHideAsync() on Expo 54 hybrid so expo-router's internal auto-hide stays active.
  },
  leave(): void {
    try { SplashScreen.hide?.(); } catch {}
    try { void SplashScreen.hideAsync?.().catch?.(() => undefined); } catch {}
  },
};

export function LaunchScreen(): null {
  return null;
}
`;
    fs.writeFileSync(launchSurfacePath, safeLaunchSurface, "utf8");
    console.log("[hybrid] Patched src/native-splash/internal/launch-surface.ts (non-blocking Expo 54 splash)");
  }

  // 13. Ensure RootErrorBoundary always dismisses native splash on render error so errors are never hidden.
  const rootErrPath = path.join(srcRoot, "components", "root-error-boundary.tsx");
  if (fs.existsSync(rootErrPath)) {
    let src = fs.readFileSync(rootErrPath, "utf8");
    const target = "  componentDidCatch(error: unknown, errorInfo: ErrorInfo) {";
    if (src.includes(target) && !src.includes("expo-splash-screen")) {
      src = src.replace(
        target,
        `  componentDidCatch(error: unknown, errorInfo: ErrorInfo) {\n    try { const sp = require("expo-splash-screen"); sp.hide?.(); void sp.hideAsync?.().catch?.(() => undefined); } catch {}`
      );
      fs.writeFileSync(rootErrPath, src, "utf8");
      console.log("[hybrid] Patched RootErrorBoundary.componentDidCatch to force-hide native splash");
    }
  }

  // 14a. v0.20.0+ gate: frame-codecs.ts only exists in the v0.20.0 hybrid source tree. v0.19.1 must
  // keep its existing bootstrap and must not see any of the new startup-stall diagnostics code.
  const hasV0200FrameCodecs = fs.existsSync(path.join(srcRoot, "runtime", "frame-codecs.ts"));
  const v0200DiagBootstrap = hasV0200FrameCodecs
    ? `
const diagG: any = globalThis;
// @ts-ignore - JS bootstrap: diagnostic ring buffer on globalThis
globalThis.__paseoDiag = [];
function pushDiag(kind: string, err: unknown): void {
  let msg: string;
  try {
    if (err instanceof Error) {
      msg = (err.name || "Error") + ": " + (err.message || "") + " | " + String(err.stack || "").split("\\n").slice(1, 5).join(" | ");
    } else {
      msg = typeof err === "string" ? err : JSON.stringify(err);
    }
  } catch {
    msg = String(err);
  }
  diagG.__paseoDiag.push({ t: Date.now(), kind, msg: String(msg).slice(0, 600) });
  if (diagG.__paseoDiag.length > 20) diagG.__paseoDiag.splice(0, diagG.__paseoDiag.length - 20);
}
try {
  const hermes = diagG.HermesInternal;
  if (hermes && typeof hermes.enablePromiseRejectionTracker === "function" && !diagG.__paseoRejectionTrackerInstalled) {
    diagG.__paseoRejectionTrackerInstalled = true;
    hermes.enablePromiseRejectionTracker({
      allRejections: true,
      onUnhandled: (_id: unknown, err: unknown) => { pushDiag("rejection", err); },
      onHandled: (_id: unknown) => {},
    });
  }
} catch {}
`
    : "";
  const v0200DiagErrorLine = hasV0200FrameCodecs ? `      pushDiag("error", error);` : "";

  // 14. Replace packages/app/index.ts with a sequential require() bootstrap + splash failsafe + on-screen crash diagnostic.
  // Static ES imports in index.ts are hoisted by Babel above try/catch and hide boot exceptions behind SplashScreen.storyboard.
  const indexTsPath = path.join(appDir, "index.ts");
  if (fs.existsSync(indexTsPath)) {
    const appVersionLabel = `v${JSON.parse(fs.readFileSync(path.join(appDir, "package.json"), "utf8")).version || "?"}`;
    // Keep upstream's pre-render side effects. v0.20.0 routing waits on hydrateLastWorkspaceSelection();
    // dropping it leaves the JS startup splash up forever (R12 root cause).
    const upstreamIndexSrc = fs.readFileSync(indexTsPath, "utf8");
    const upstreamBootCalls = [
      ["sweepOrphanedWorkspaceDrafts", "./src/workspace-tabs/sweep-orphaned-drafts"],
      ["hydrateLastWorkspaceSelection", "./src/stores/navigation-active-workspace-store"],
    ]
      .filter(([fn]) => upstreamIndexSrc.includes(`void ${fn}();`))
      .map(([fn, mod]) => {
        console.log(`[hybrid] Keeping upstream boot call ${fn}() in index.ts`);
        return `  currentStage = "7b:${fn}";\n  void require("${mod}").${fn}();\n  bootStages.push(currentStage);\n`;
      })
      .join("");
    const safeIndexTs = `/* Paseo ${appVersionLabel} x Expo 54 iOS 15.0 safe bootstrap + early diagnostic shield */
const g = globalThis;
${v0200DiagBootstrap}
const bootStages = [];
let bootMounted = false;
let diagShown = false;

function forceHideSplash() {
  try {
    const sp = require("expo-splash-screen");
    if (typeof sp.hide === "function") sp.hide();
    if (typeof sp.hideAsync === "function") {
      Promise.resolve(sp.hideAsync()).catch(() => undefined);
    }
  } catch {}
}

function formatErr(err) {
  if (err instanceof Error) {
    return \`\${err.name}: \${err.message}\\n\\n\${err.stack || "(no stack)"}\`;
  }
  try {
    return typeof err === "string" ? err : JSON.stringify(err, null, 2);
  } catch {
    return String(err);
  }
}

function showBootDiagnosticScreen(stage, err) {
  forceHideSplash();
  const detail = formatErr(err);
  if (diagShown) return;
  diagShown = true;
  try {
    const React = require("react");
    const RN = require("react-native");
    if (!bootMounted) {
      const DiagApp = () =>
        React.createElement(
          RN.SafeAreaView,
          { style: { flex: 1, backgroundColor: "#111111" } },
          React.createElement(
            RN.ScrollView,
            { contentContainerStyle: { padding: 16, paddingTop: 24 } },
            React.createElement(
              RN.Text,
              { style: { color: "#ff5555", fontSize: 18, fontWeight: "700", marginBottom: 8 } },
              "Paseo ${appVersionLabel} iOS15 Boot Error"
            ),
            React.createElement(
              RN.Text,
              { style: { color: "#ffcc66", fontSize: 13, marginBottom: 12 }, selectable: true },
              \`Failed at stage: \${stage}\\nCompleted: \${bootStages.join(" -> ") || "(none)"}\`
            ),
            React.createElement(
              RN.Text,
              { style: { color: "#eeeeee", fontSize: 12, fontFamily: "Menlo" }, selectable: true },
              detail
            )
          )
        );
      RN.AppRegistry.registerComponent("main", () => DiagApp);
      bootMounted = true;
    } else if (RN.Alert && typeof RN.Alert.alert === "function") {
      RN.Alert.alert(\`Paseo Error (\${stage})\`, detail.slice(0, 1200));
    }
  } catch {}
}

// Install global JS error hook before any app module loads
try {
  if (g.ErrorUtils && typeof g.ErrorUtils.setGlobalHandler === "function") {
    const prevHandler =
      typeof g.ErrorUtils.getGlobalHandler === "function" ? g.ErrorUtils.getGlobalHandler() : null;
    g.ErrorUtils.setGlobalHandler((error, isFatal) => {
      forceHideSplash();
      if (isFatal) {
        showBootDiagnosticScreen("global-fatal", error);
        try {
          if (typeof prevHandler === "function") prevHandler(error, false);
        } catch {}
        return;
      }
${v0200DiagErrorLine}
      try {
        if (typeof prevHandler === "function") prevHandler(error, isFatal);
      } catch {}
    });
  }
} catch {}

// Hard 3s failsafe: never allow SplashScreen.storyboard to hang indefinitely
setTimeout(() => {
  forceHideSplash();
}, 3000);

let currentStage = "1:install-early";
try {
  require("./src/polyfills/install-early");
  bootStages.push(currentStage);

  currentStage = "2:unistyles";
  require("./src/styles/unistyles");
  bootStages.push(currentStage);

  currentStage = "3:metro-runtime";
  require("@expo/metro-runtime");
  bootStages.push(currentStage);

  currentStage = "4:fast-refresh";
  require("expo-router/build/fast-refresh");
  bootStages.push(currentStage);

  currentStage = "5:renderRootComponent-import";
  const { renderRootComponent } = require("expo-router/build/renderRootComponent");
  bootStages.push(currentStage);

  currentStage = "6:watchdog";
  const { startWatchdog } = require("./src/watchdog");
  bootStages.push(currentStage);

  currentStage = "7:root-app";
  const { RootApp } = require("./src/root-app");
  bootStages.push(currentStage);

${upstreamBootCalls}
  currentStage = "8:start-and-render";
  startWatchdog();
  renderRootComponent(RootApp);
  bootMounted = true;
  bootStages.push(currentStage);
} catch (err) {
  showBootDiagnosticScreen(currentStage, err);
}
`;
    fs.writeFileSync(indexTsPath, safeIndexTs, "utf8");
    console.log("[hybrid] Replaced packages/app/index.ts with sequential boot + splash failsafe + diagnostic screen");
  }

  // 14b. Patch A + B2. Both are v0.20.0+ only (gated by the presence of frame-codecs.ts).
  if (hasV0200FrameCodecs) {
    patchDisableNativeFrameCodecs(srcRoot);
    patchStartupStallDiagnostics(srcRoot);
  } else {
    console.log("[hybrid] skip disable native frame compression: packages/app/src/runtime/frame-codecs.ts not found (v0.19.1)");
    console.log("[hybrid] skip startup stall diagnostics: packages/app/src/runtime/frame-codecs.ts not found (v0.19.1)");
  }

  // 15. RN 0.82+ "DOM Node APIs" are OFF in RN 0.81.5 (enableAccessToHostTreeInFabric=false), so native
  // View refs have no getBoundingClientRect()/parentElement. v0.18.2 calls them on native paths:
  //   - MessagePreview useLayoutEffect -> "undefined is not a function" on every user message render
  //   - keyboard measureAtRest -> parentElement undefined -> null rect -> composer autocomplete never shows
  patchHybridSourceSoft(
    path.join(srcRoot, "components", "user-message", "index.tsx"),
    "    applyBodyHeight(bodyRef.current!.getBoundingClientRect().height);",
    `    // RN 0.81.5 hybrid: View refs have no DOM getBoundingClientRect() (RN 0.82+), fall back to measure().
    const bodyNode = bodyRef.current as unknown as {
      getBoundingClientRect?: () => { height: number };
      measure?: (cb: (x: number, y: number, width: number, height: number) => void) => void;
    } | null;
    if (typeof bodyNode?.getBoundingClientRect === "function") {
      applyBodyHeight(bodyNode.getBoundingClientRect().height);
    } else {
      bodyNode?.measure?.((_x, _y, _width, height) => applyBodyHeight(height));
    }`,
    "MessagePreview getBoundingClientRect -> measure() fallback (RN 0.81 DOM APIs off)"
  );
  patchHybridSourceSoft(
    path.join(srcRoot, "keyboard", "shift", "internal", "measure.ts"),
    `  const parent = frame.parentElement;
  if (!parent) return Promise.resolve(null);`,
    `  // RN 0.81.5 hybrid: no DOM parentElement on View refs (RN 0.82+); use the default window rect instead.
  const parent = (frame as unknown as {
    parentElement?: { getBoundingClientRect?: () => WindowRect } | null;
  }).parentElement;
  if (parent === undefined || (parent && typeof parent.getBoundingClientRect !== "function")) {
    return measureInWindow(element);
  }
  if (!parent || !parent.getBoundingClientRect) return Promise.resolve(null);`,
    "KeyboardTranslationScope.measureAtRest parentElement -> measureInWindow fallback (RN 0.81 DOM APIs off)"
  );

  // 16. React 19.2-only `useEffectEvent` (v0.19.0+ composer/input/input.tsx) is undefined on React 19.1.0
  // -> "undefined is not a function" the first time the composer renders. Route every
  // `import { useEffectEvent } from "react"` to a ref-based shim (uses React's own if present).
  const shimPath = path.join(srcRoot, "polyfills", "use-effect-event.ts");
  const shimSource = `import * as React from "react";

/** React 19.2 \`useEffectEvent\` shim for the iOS 15 Expo 54 / React 19.1.0 hybrid build. */
type AnyFunction = (...args: any[]) => any;

function useEffectEventShim<T extends AnyFunction>(callback: T): T {
  const latest = React.useRef(callback);
  React.useInsertionEffect(() => {
    latest.current = callback;
  });
  return React.useCallback(((...args: Parameters<T>) => latest.current(...args)) as T, []);
}

const nativeUseEffectEvent = (React as unknown as { useEffectEvent?: <T extends AnyFunction>(callback: T) => T })
  .useEffectEvent;

export const useEffectEvent: <T extends AnyFunction>(callback: T) => T =
  typeof nativeUseEffectEvent === "function" ? nativeUseEffectEvent : useEffectEventShim;
`;
  let shimmedFiles = 0;
  function walkForUseEffectEvent(dir) {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (ent.name === "node_modules") continue;
        walkForUseEffectEvent(full);
        continue;
      }
      if (!/\.(ts|tsx)$/.test(ent.name) || full === shimPath) continue;
      const src = fs.readFileSync(full, "utf8");
      if (!src.includes("useEffectEvent")) continue;
      let changed = false;
      const next = src.replace(/import\s*\{([^}]*)\}\s*from\s*(["'])react\2;?/g, (whole, names) => {
        const parts = names.split(",").map((s) => s.trim()).filter(Boolean);
        if (!parts.includes("useEffectEvent")) return whole;
        changed = true;
        const rest = parts.filter((p) => p !== "useEffectEvent");
        const restImport = rest.length > 0 ? `import { ${rest.join(", ")} } from "react";\n` : "";
        return `${restImport}import { useEffectEvent } from "@/polyfills/use-effect-event";`;
      });
      if (changed) {
        fs.writeFileSync(full, next, "utf8");
        shimmedFiles++;
        console.log(`[hybrid] Routed useEffectEvent -> @/polyfills/use-effect-event in ${path.relative(repoDir, full)}`);
      } else if (/\buseEffectEvent\b/.test(src) && /from\s*["']react["']/.test(src) && !src.includes("@/polyfills/use-effect-event")) {
        console.warn(`[hybrid] WARN useEffectEvent referenced but import not rewritten: ${path.relative(repoDir, full)}`);
      }
    }
  }
  walkForUseEffectEvent(srcRoot);
  walkForUseEffectEvent(path.join(appDir, "modules"));
  if (shimmedFiles > 0) {
    fs.mkdirSync(path.dirname(shimPath), { recursive: true });
    fs.writeFileSync(shimPath, shimSource, "utf8");
    console.log(`[hybrid] Wrote React 19.2 useEffectEvent shim -> ${path.relative(repoDir, shimPath)} (${shimmedFiles} file(s))`);
  }

  // 17. iOS KeyboardTranslateView (v0.18.2+) drives translateY with the RN Animated *native driver*
  // and also commits a "resting" transform from React state (RestingFrame). That relies on RN 0.86
  // Fabric re-syncing native-animated props after a commit. On RN 0.81.5 the two fight:
  //   - RCTViewComponentView re-applies the committed transform on every resize, but skips later
  //     transform prop changes once Animated "manages" the key -> after sending (composer shrinks
  //     while the keyboard hides) the composer stays floating at keyboard height;
  //   - measureInWindow includes the committed lift, and the portal'd popover is lifted again by its
  //     own KeyboardTranslateView -> "/" and "@" autocomplete jumps to the top of the screen with a
  //     tiny maxHeight (lift counted twice).
  // Replace it with the Reanimated driver the Android build already uses (shared `shift` value, which
  // the provider reconciles to 0 on a hidden keyboard end; Reanimated re-applies its transform on
  // every React commit), and measure "at rest" from a zero-size stationary probe in the parent
  // instead of RN 0.82+ parentElement/getBoundingClientRect.
  const translateIosPath = path.join(srcRoot, "keyboard", "shift", "internal", "translate.ios.tsx");
  if (fs.existsSync(translateIosPath)) {
    const translateIosSrc = fs.readFileSync(translateIosPath, "utf8");
    if (translateIosSrc.includes("RestingFrame") && translateIosSrc.includes("useKeyboardTranslationScope")) {
      fs.writeFileSync(translateIosPath, HYBRID_TRANSLATE_IOS_SOURCE, "utf8");
      console.log("[hybrid] Replaced keyboard/shift/internal/translate.ios.tsx with Reanimated driver + stationary probe measureAtRest (RN 0.81)");
    } else {
      console.warn("[hybrid] WARN translate.ios.tsx has no RestingFrame/useKeyboardTranslationScope; left unchanged");
    }
  }

  // 18. Daemon password on an already-paired host (v0.19.x): when the desktop sets
  // `daemon.auth.password`, the relay hello is rejected (`hello.rejected: password_required`,
  // close 4401). Upstream stops retrying but the agent screen keeps saying "正在重新连接" and the
  // only advice is "remove the host and add it again" -- there is no way to type the password for
  // a saved host. Add an in-app password sheet (AdaptiveModalSheet, same look as the pairing-link
  // password field; R3 used the native Alert.prompt, which looked out of place) that opens on auth
  // failure and shows wrong-password errors inline. Since R5 it cannot be dismissed (backdrop
  // pressBehavior "none", no swipe/close/cancel): a dismissed prompt left the agent screen stuck on
  // "正在重新连接". It closes once the host is online. Plus
  // "输入主机密码" buttons on the agent-unavailable screen and the host settings page. The password
  // goes through the existing HostRuntimeStore.setHostPassword(), which re-probes immediately.
  patchHostPasswordPrompt(srcRoot);

  // 19. Compact "details" sheets (context-window ring, etc.) open over a focused composer and the
  // keyboard stays up, covering the sheet. AdaptiveModalSheet already calls Keyboard.dismiss() when
  // it opens; give DetailsSheet the same behaviour.
  patchDetailsSheetKeyboard(srcRoot);

  // 20. Render SVG files natively inside a sandboxed WKWebView (with Preview/Source toggle) instead
  // of expo-image / SDWebImageSVGCoder (CoreSVG crashes on iOS 15 animated/complex SVGs), and
  // block SVG URIs from reaching expo-image's measureImage / ViewportImage on native.
  patchSvgPreviewSupport(srcRoot);

  // 21. Downscale every picked photo on the iOS15 hybrid (R15): large JPEG/PNG originals are
  // re-rendered at 2000px, and RAW/DNG becomes downscaled JPEG instead of full-size lossless PNG.
  patchPickedImageDownscale(srcRoot);

  // 22. R16: add a native "Take photo" entry to the composer "+" attachment menu.
  patchCameraAttachment(srcRoot);
  // 23. R16: request an iOS background grace window so in-flight sends/uploads finish.
  patchBackgroundGrace(appDir);
  // 24. R17: a backgrounded app no longer counts as present, so finished replies are pushed.
  patchBackgroundAwayPresence(srcRoot);
}

function patchStrictFile(filePath, marker, edits, label) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`[hybrid] ${label}: file not found: ${path.relative(repoDir, filePath)}`);
  }
  let src = fs.readFileSync(filePath, "utf8").replace(/\r\n/g, "\n");
  if (src.includes(marker)) {
    console.log(`[hybrid] Already applied ${label} -> ${path.relative(repoDir, filePath)}`);
    return;
  }
  for (const [target, , desc] of edits) {
    const normalizedTarget = target.replace(/\r\n/g, "\n");
    const count = src.split(normalizedTarget).length - 1;
    if (count !== 1) {
      throw new Error(
        `[hybrid] ${label}: expected 1 match for "${desc}" in ${path.relative(repoDir, filePath)}, found ${count}`
      );
    }
  }
  for (const [target, replacement] of edits) {
    const normalizedTarget = target.replace(/\r\n/g, "\n");
    src = src.replace(normalizedTarget, () => replacement);
  }
  fs.writeFileSync(filePath, src, "utf8");
  console.log(`[hybrid] Applied ${label} (${edits.length} edit(s)) -> ${path.relative(repoDir, filePath)}`);
}

// R17: the daemon's PRESENCE_THRESHOLD_MS (180s) suppresses a push while any connected client
// looks present. Backgrounding the app leaves lastActivityAtMs fresh, so a reply that finishes
// after the user swipes away is never pushed. Age that timestamp past the threshold on blur;
// returning to the foreground still restores it through upstream recordUserActivity().
function patchBackgroundAwayPresence(srcRoot) {
  patchStrictFile(
    path.join(srcRoot, "hooks", "client-activity-tracker.ts"),
    "[paseo-ios15] background = away",
    [
      [
        `export const HEARTBEAT_INTERVAL_MS = 15_000;`,
        `export const HEARTBEAT_INTERVAL_MS = 15_000;
// [paseo-ios15] background = away: well past the daemon's 180s PRESENCE_THRESHOLD_MS, with margin
// for clock skew between the phone and the daemon host.
const BACKGROUND_AWAY_ACTIVITY_AGE_MS = 600_000;`,
        "BACKGROUND_AWAY_ACTIVITY_AGE_MS constant",
      ],
      [
        `  let lastActivityAtMs = now();`,
        `  let lastActivityAtMs = input.initialAppVisible ? now() : now() - BACKGROUND_AWAY_ACTIVITY_AGE_MS;`,
        "tracker created in the background starts away",
      ],
      [
        `  function recordUserActivity(): void {
    lastActivityAtMs = now();
  }`,
        `  function recordUserActivity(): void {
    // [paseo-ios15] background = away: late touch/focus events after blur must not refresh presence.
    if (!appVisible) return;
    lastActivityAtMs = now();
  }`,
        "no activity recorded while backgrounded",
      ],
      [
        `      if (!nextVisible) {
        backgroundedAtMs = now();
        return { changed: true };
      }`,
        `      if (!nextVisible) {
        backgroundedAtMs = now();
        // [paseo-ios15] background = away: report the last activity as older than the daemon's
        // presence window so a reply that finishes while the app is in the background is pushed.
        lastActivityAtMs = Math.min(lastActivityAtMs, now() - BACKGROUND_AWAY_ACTIVITY_AGE_MS);
        return { changed: true };
      }`,
        "background transition ages lastActivityAtMs",
      ],
    ],
    "background = away presence"
  );
}

// v0.19.1 / v0.20.0: downscale all picked photos on the iOS15 hybrid (R15). A 30MB RAW sent as
// base64 inline plus a second photo can exceed the relay's 150s transfer budget; large JPEG/PNG
// originals are re-rendered at MAX_PICKED_IMAGE_EDGE and RAW/DNG becomes compressed JPEG.
function patchPickedImageDownscale(srcRoot) {
  const filePath = path.join(srcRoot, "hooks", "picked-image-normalizer.ts");
  if (!fs.existsSync(filePath)) {
    console.log(`[hybrid] skip picked image downscale: ${path.relative(repoDir, filePath)} not found`);
    return;
  }
  patchStrictFile(
    filePath,
    "// [paseo-ios15] downscale all picked photos (R15)",
    [
      [
        `/**
 * Longest edge, in pixels, applied when converting HEIC/HEIF camera photos to JPEG.
 * Already-supported JPEG/PNG assets keep their original resolution and quality.
 */
export const MAX_PICKED_IMAGE_EDGE = 2000;`,
        `/**
 * Longest edge, in pixels, applies to all picked photos on the iOS15 hybrid.
 */
// [paseo-ios15] downscale all picked photos (R15)
export const MAX_PICKED_IMAGE_EDGE = 2000;`,
        "MAX_PICKED_IMAGE_EDGE comment",
      ],
      [
        `function isHeifAsset(asset: ExpoImagePickerAssetLike, header: Uint8Array | null): boolean {
  if (isHeifHeader(header)) {
    return true;
  }
  const mimeType = asset.mimeType?.split(";")[0]?.trim().toLowerCase();
  if (mimeType === "image/heic" || mimeType === "image/heif") {
    return true;
  }
  return [asset.uri, asset.fileName].some((path) => {
    const extension = extensionFromPath(path);
    return extension === "heic" || extension === "heif";
  });
}
`,
        `function isHeifAsset(asset: ExpoImagePickerAssetLike, header: Uint8Array | null): boolean {
  if (isHeifHeader(header)) {
    return true;
  }
  const mimeType = asset.mimeType?.split(";")[0]?.trim().toLowerCase();
  if (mimeType === "image/heic" || mimeType === "image/heif") {
    return true;
  }
  return [asset.uri, asset.fileName].some((path) => {
    const extension = extensionFromPath(path);
    return extension === "heic" || extension === "heif";
  });
}

// [paseo-ios15] downscale all picked photos (R15)
const RAW_PHOTO_EXTENSIONS = new Set([
  "dng", "raw", "cr2", "cr3", "nef", "arw", "orf", "rw2", "raf",
]);

function isRawPhotoAsset(asset: ExpoImagePickerAssetLike): boolean {
  const mimeType = asset.mimeType?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (mimeType.includes("dng") || mimeType.includes("raw")) {
    return true;
  }
  return RAW_PHOTO_EXTENSIONS.has(extensionFromPath(asset.fileName ?? asset.uri) ?? "");
}
`,
        "isRawPhotoAsset helper",
      ],
      [
        `/**
 * Camera photos (HEIC on iPhone) have no transparency, so JPEG keeps them small.
 * Other unsupported formats may carry alpha and become lossless PNG.
 */
function convertedFormat(
  asset: ExpoImagePickerAssetLike,
  header: Uint8Array | null,
): SupportedPickedImageFormat {
  return isHeifAsset(asset, header) ? JPEG_FORMAT : PNG_FORMAT;
}`,
        `/**
 * Camera photos (HEIC on iPhone) and RAW/DNG photos have no transparency, so JPEG keeps them small.
 * Other unsupported formats may carry alpha and become lossless PNG.
 */
// [paseo-ios15] downscale all picked photos (R15)
function convertedFormat(
  asset: ExpoImagePickerAssetLike,
  header: Uint8Array | null,
): SupportedPickedImageFormat {
  return isHeifAsset(asset, header) || isRawPhotoAsset(asset) ? JPEG_FORMAT : PNG_FORMAT;
}`,
        "convertedFormat RAW -> JPEG",
      ],
      [
        `      const supportedFormat = pickedAssetSupportedFormat(asset, header);
      if (supportedFormat) {
        return {
          source: { kind: "file_uri", uri: asset.uri },
          mimeType: supportedFormat.mimeType,
          fileName: replaceFileExtension(asset.fileName, supportedFormat.extension),
        };
      }

      const outputFormat = convertedFormat(asset, header);
      const resize = isHeifAsset(asset, header) ? resizeToFit(asset) : null;`,
        `      const supportedFormat = pickedAssetSupportedFormat(asset, header);
      if (supportedFormat) {
        const fit = resizeToFit(asset);
        if (fit === null) {
          return {
            source: { kind: "file_uri", uri: asset.uri },
            mimeType: supportedFormat.mimeType,
            fileName: replaceFileExtension(asset.fileName, supportedFormat.extension),
          };
        }
        // [paseo-ios15] downscale all picked photos (R15)
        const renderedUri = await render(asset.uri, {
          format: supportedFormat.render,
          compress: JPEG_COMPRESS,
          resize: fit,
        });
        return {
          source: { kind: "file_uri", uri: renderedUri },
          mimeType: supportedFormat.mimeType,
          fileName: replaceFileExtension(asset.fileName, supportedFormat.extension),
        };
      }

      const outputFormat = convertedFormat(asset, header);
      // [paseo-ios15] downscale all picked photos (R15)
      const resize = resizeToFit(asset);`,
        "normalizePickedImageAssetsWith downscale branches",
      ],
    ],
    "picked image downscale"
  );
}

// R16: native camera capture from the composer "+" attachment menu. The camera
// result goes through the same normalizePickedImageAssets() as pickImages, so
// R15's 2000px downscale applies to photos too.
function patchCameraAttachment(srcRoot) {
  const hookPath = path.join(srcRoot, "hooks", "use-image-attachment-picker.ts");
  if (!fs.existsSync(hookPath)) {
    console.log(`[hybrid] skip camera attachment hook: ${path.relative(repoDir, hookPath)} not found`);
  } else {
    patchStrictFile(
      hookPath,
      "// [paseo-ios15] R16 native camera attachment",
      [
        [
          `interface UseImageAttachmentPickerResult {
  pickImages: () => Promise<PickedImageAttachmentInput[] | null>;
}`,
          `interface UseImageAttachmentPickerResult {
  pickImages: () => Promise<PickedImageAttachmentInput[] | null>;
  // [paseo-ios15] R16 native camera attachment
  takePhoto: () => Promise<PickedImageAttachmentInput[] | null>;
}`,
          "takePhoto in UseImageAttachmentPickerResult",
        ],
        [
          `  return { pickImages };
}`,
          `  // [paseo-ios15] R16: same normalization as pickImages (incl. R15 2000px downscale).
  const takePhoto = useCallback(async () => {
    if (isPickingRef.current) {
      return null;
    }
    isPickingRef.current = true;
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          t("imageAttachmentPicker.permissionTitle"),
          t("imageAttachmentPicker.permissionMessage"),
        );
        return null;
      }
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ["images"] as ImagePicker.MediaType[],
        quality: 1,
      });

      if (result.canceled) {
        return null;
      }

      return await normalizePickedImageAssets(result.assets);
    } catch (error) {
      console.error("[ImageAttachmentPicker] Failed to take photo:", error);
      Alert.alert(t("imageAttachmentPicker.errorTitle"), t("imageAttachmentPicker.failedToSelect"));
      return null;
    } finally {
      isPickingRef.current = false;
    }
  }, [t]);

  return { pickImages, takePhoto };
}`,
          "takePhoto callback",
        ],
      ],
      "camera attachment hook"
    );
  }

  const composerPath = path.join(srcRoot, "composer", "index.tsx");
  if (!fs.existsSync(composerPath)) {
    console.log(`[hybrid] skip camera attachment composer: ${path.relative(repoDir, composerPath)} not found`);
  } else {
    const composerSrc = fs.readFileSync(composerPath, "utf8");
    // v0.20.0 uses per-icon subpath imports; v0.19.1 uses named imports from the
    // package root. Do not force-adapt the old tree: report a skip instead.
    if (!composerSrc.includes('import ImageIcon from "lucide-react-native/icons/image";')) {
      console.log(`[hybrid] skip camera attachment composer: lucide icon import anchor differs (v0.19.1) -> ${path.relative(repoDir, composerPath)}`);
    } else {
      patchStrictFile(
        composerPath,
        "// [paseo-ios15] R16 camera attachment menu",
        [
          [
            `import ImageIcon from "lucide-react-native/icons/image";`,
            `import ImageIcon from "lucide-react-native/icons/image";
import CameraIcon from "lucide-react-native/icons/camera";`,
            "CameraIcon import",
          ],
          [
            `  const { pickImages } = useImageAttachmentPicker();`,
            `  const { pickImages, takePhoto } = useImageAttachmentPicker();`,
            "takePhoto hook destructure",
          ],
          [
            `  const handlePickImage = useCallback(async () => {
    const newImages = await pickAndPersistImages({
      pickImages,
      persister: composerImageAttachmentPersister,
    });
    if (newImages.length === 0) return;
    addImages(newImages);
  }, [addImages, pickImages]);
`,
            `  const handlePickImage = useCallback(async () => {
    const newImages = await pickAndPersistImages({
      pickImages,
      persister: composerImageAttachmentPersister,
    });
    if (newImages.length === 0) return;
    addImages(newImages);
  }, [addImages, pickImages]);

  // [paseo-ios15] R16 camera attachment menu
  const handleTakePhoto = useCallback(async () => {
    const newImages = await pickAndPersistImages({
      pickImages: takePhoto,
      persister: composerImageAttachmentPersister,
    });
    if (newImages.length === 0) return;
    addImages(newImages);
  }, [addImages, takePhoto]);
`,
            "handleTakePhoto callback",
          ],
          [
            `    if (isNative) {
      items.push({
        id: "paste-image",`,
            `    if (isNative) {
      items.push({
        id: "camera",
        label: t("composer.attachments.takePhoto"),
        icon: <ThemedCameraIcon size={ICON_SIZE.md} uniProps={iconForegroundMutedMapping} />,
        onSelect: () => {
          void handleTakePhoto();
        },
      });
      items.push({
        id: "paste-image",`,
            "camera attachment menu item",
          ],
          [
            `  }, [
    forgePresentation,
    handlePasteImage,
    handlePickFile,
    handlePickImage,
    pluginAttachments.menuItems,
    t,
  ]);`,
            `  }, [
    forgePresentation,
    handlePasteImage,
    handlePickFile,
    handlePickImage,
    handleTakePhoto,
    pluginAttachments.menuItems,
    t,
  ]);`,
            "attachment menu useMemo deps",
          ],
          [
            `const ThemedImageIcon = withUnistyles(ImageIcon);`,
            `const ThemedImageIcon = withUnistyles(ImageIcon);
const ThemedCameraIcon = withUnistyles(CameraIcon);`,
            "ThemedCameraIcon",
          ],
        ],
        "camera attachment composer"
      );
    }
  }

  // TranslationResources is derived from typeof en, so every locale catalog
  // must carry the new key or tsgo reports a missing property.
  const cameraI18n = [
    { file: "en.ts", paste: `      pasteImage: "Paste image",`, value: "Take photo" },
    { file: "zh-CN.ts", paste: `      pasteImage: "粘贴图片",`, value: "拍照" },
    { file: "es.ts", paste: `      pasteImage: "Pegar imagen",`, value: "Take photo" },
    { file: "fr.ts", paste: `      pasteImage: "Coller une image",`, value: "Take photo" },
    { file: "ja.ts", paste: `      pasteImage: "画像を貼り付け",`, value: "Take photo" },
    { file: "ar.ts", paste: `      pasteImage: "لصق صورة",`, value: "Take photo" },
    { file: "ru.ts", paste: `      pasteImage: "Вставить изображение",`, value: "Take photo" },
    { file: "pt-BR.ts", paste: `      pasteImage: "Colar imagem",`, value: "Take photo" },
    { file: "ko.ts", paste: `      pasteImage: "이미지 붙여넣기",`, value: "Take photo" },
  ];
  for (const loc of cameraI18n) {
    const filePath = path.join(srcRoot, "i18n", "resources", loc.file);
    if (!fs.existsSync(filePath)) {
      console.log(`[hybrid] skip camera attachment i18n: ${path.relative(repoDir, filePath)} not found`);
      continue;
    }
    patchStrictFile(
      filePath,
      `takePhoto: ${JSON.stringify(loc.value)},`,
      [
        [
          loc.paste,
          `${loc.paste}\n      takePhoto: ${JSON.stringify(loc.value)},`,
          "composer.attachments.takePhoto",
        ],
      ],
      `camera attachment i18n (${loc.file})`
    );
  }
}

// R16: Objective-C module compiled by paseo-press-feedback's `source_files = "**/*.{h,m,swift}"`.
function patchBackgroundGrace(appDir) {
  const filePath = path.join(appDir, "modules", "paseo-press-feedback", "ios", "PaseoBackgroundGrace.m");
  const marker = "[paseo-ios15] R16";
  if (fs.existsSync(filePath)) {
    if (fs.readFileSync(filePath, "utf8").includes(marker)) {
      console.log(`[hybrid] Already applied background grace -> ${path.relative(repoDir, filePath)}`);
    } else {
      console.log(`[hybrid] skip background grace: ${path.relative(repoDir, filePath)} exists without R16 marker`);
    }
    return;
  }
  if (!fs.existsSync(path.dirname(filePath))) {
    console.log(`[hybrid] skip background grace: ${path.relative(repoDir, path.dirname(filePath))} not found`);
    return;
  }
  const source = `#import <UIKit/UIKit.h>
// [paseo-ios15] R16: keep JS + sockets alive ~25s after backgrounding so in-flight sends/uploads finish.
@interface PaseoBackgroundGrace : NSObject
@end
@implementation PaseoBackgroundGrace
static UIBackgroundTaskIdentifier gPaseoGraceTask;
static NSUInteger gPaseoGraceGeneration = 0;
+ (void)load {
  gPaseoGraceTask = UIBackgroundTaskInvalid;
  dispatch_async(dispatch_get_main_queue(), ^{
    NSNotificationCenter *nc = NSNotificationCenter.defaultCenter;
    [nc addObserverForName:UIApplicationDidEnterBackgroundNotification object:nil queue:NSOperationQueue.mainQueue usingBlock:^(__unused NSNotification *note) { [PaseoBackgroundGrace paseo_begin]; }];
    [nc addObserverForName:UIApplicationWillEnterForegroundNotification object:nil queue:NSOperationQueue.mainQueue usingBlock:^(__unused NSNotification *note) { [PaseoBackgroundGrace paseo_end]; }];
  });
}
+ (void)paseo_begin {
  [self paseo_end];
  NSUInteger generation = ++gPaseoGraceGeneration;
  gPaseoGraceTask = [UIApplication.sharedApplication beginBackgroundTaskWithName:@"paseo-send-grace" expirationHandler:^{ [PaseoBackgroundGrace paseo_end]; }];
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(25 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
    if (generation == gPaseoGraceGeneration) { [PaseoBackgroundGrace paseo_end]; }
  });
}
+ (void)paseo_end {
  UIBackgroundTaskIdentifier task = gPaseoGraceTask;
  gPaseoGraceTask = UIBackgroundTaskInvalid;
  if (task != UIBackgroundTaskInvalid) {
    [UIApplication.sharedApplication endBackgroundTask:task];
  }
}
@end
`;
  fs.writeFileSync(filePath, source, "utf8");
  console.log(`[hybrid] Applied background grace -> ${path.relative(repoDir, filePath)}`);
}

// v0.20.0+ only: disable the native deflate-raw frame codec on the Expo 54 hybrid build.
// When the client does not advertise frame_codecs the upstream websocket server skips compression.
function patchDisableNativeFrameCodecs(srcRoot) {
  const filePath = path.join(srcRoot, "runtime", "frame-codecs.ts");
  if (!fs.existsSync(filePath)) {
    console.log("[hybrid] skip disable native frame compression: packages/app/src/runtime/frame-codecs.ts not found");
    return;
  }
  patchStrictFile(
    filePath,
    "// [paseo-ios15] native deflate-raw frame codec disabled on Expo 54 hybrid (startup stall diagnosis)",
    [
      [
        `import type { FrameCodec } from "@getpaseo/protocol/frame-transport";
import { createNativeDeflateRawCodec } from "../../modules/paseo-compression";

let cached: readonly FrameCodec[] | null = null;

/** Native iOS/Android host codecs; empty when the native module is absent in the binary. */
export function createAppFrameCodecs(): readonly FrameCodec[] {
  if (cached !== null) return cached;
  const deflate = createNativeDeflateRawCodec();
  cached = deflate ? [deflate] : [];
  return cached;
}
`,
        `import type { FrameCodec } from "@getpaseo/protocol/frame-transport";

// [paseo-ios15] native deflate-raw frame codec disabled on Expo 54 hybrid (startup stall diagnosis)
/** Native host codecs are intentionally empty on the Expo 54 hybrid build. */
export function createAppFrameCodecs(): readonly FrameCodec[] {
  return [];
}
`,
        "createAppFrameCodecs -> empty codec list",
      ],
    ],
    "disable native frame compression"
  );
}

const STARTUP_STALL_DIAGNOSTICS_SOURCE = `// [paseo-ios15] Startup stall diagnostics for the Expo 54 hybrid build (v0.20.0 R13).
import React, { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { usePathname } from "expo-router";
import {
  useHostRegistryStatus,
  useHostRuntimeConnectionStatuses,
  useHosts,
} from "@/runtime/host-runtime";
import { useHasHydratedWorkspaces, useWorkspaceExists } from "@/stores/session-store-hooks";
import {
  useIsLastWorkspaceSelectionHydrated,
  useLastWorkspaceSelection,
} from "@/stores/navigation-active-workspace-store";

type DiagEntry = { t: number; kind: string; msg: string };

function safeJson(value: unknown): string {
  try {
    const out = JSON.stringify(value);
    return out === undefined ? String(value) : out;
  } catch {
    return String(value);
  }
}

/** Overlay shown only when the startup screen has been up for more than 12 seconds. */
export function PaseoStartupStallDiagnostics() {
  const pathname = usePathname();
  const hosts = useHosts();
  const hostServerIds = useMemo(() => hosts.map((host) => host.serverId), [hosts]);
  const connectionStatuses = useHostRuntimeConnectionStatuses(hostServerIds);
  const hostRegistryStatus = useHostRegistryStatus();
  const lastSelection = useLastWorkspaceSelection();
  const isLastSelectionHydrated = useIsLastWorkspaceSelectionHydrated();
  const selectionServerId = lastSelection?.serverId ?? null;
  const selectionWorkspaceId = lastSelection?.workspaceId ?? null;
  const hasHydratedWorkspaces = useHasHydratedWorkspaces(selectionServerId);
  const workspaceExists = useWorkspaceExists(selectionServerId, selectionWorkspaceId);

  const [visible, setVisible] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 12000);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!visible) return;
    const timer = setInterval(() => setTick((value) => value + 1), 2000);
    return () => clearInterval(timer);
  }, [visible]);

  if (!visible) return null;

  const entries: DiagEntry[] = (globalThis as any).__paseoDiag ?? [];
  const lines: string[] = [];
  lines.push("refresh #" + tick + " @ " + Date.now());
  lines.push("pathname: " + safeJson(pathname));
  lines.push("hosts.count: " + hosts.length);
  hosts.forEach((host, index) => {
    lines.push(
      "host[" + index + "].serverId: " + safeJson(host.serverId) +
        " connectionStatus: " + safeJson(connectionStatuses.get(host.serverId) ?? "unknown"),
    );
  });
  lines.push("hostRegistryStatus: " + safeJson(hostRegistryStatus));
  lines.push("lastWorkspaceSelection: " + safeJson(lastSelection));
  lines.push("isLastWorkspaceSelectionHydrated: " + safeJson(isLastSelectionHydrated));
  lines.push("hasHydratedWorkspaces(" + safeJson(selectionServerId) + "): " + safeJson(hasHydratedWorkspaces));
  lines.push(
    "workspaceExists(" + safeJson(selectionServerId) + ", " + safeJson(selectionWorkspaceId) + "): " +
      safeJson(workspaceExists),
  );
  const recent = entries.slice(-10);
  lines.push("diag.count: " + entries.length);
  for (const entry of recent) {
    lines.push("diag " + safeJson(entry.t) + " [" + safeJson(entry.kind) + "] " + safeJson(entry.msg));
  }

  return (
    <View style={styles.overlay} pointerEvents="box-none">
      <View style={styles.panel}>
        <View style={styles.header}>
          <Text style={styles.title}>{"Paseo v0.20.0 R13 启动诊断（停留 >12s）"}</Text>
          <Pressable onPress={() => setVisible(false)} style={styles.hideButton}>
            <Text style={styles.hideText}>隐藏</Text>
          </Pressable>
        </View>
        <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
          {lines.map((line, index) => (
            <Text key={index} selectable style={styles.line}>
              {line}
            </Text>
          ))}
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: "55%",
    backgroundColor: "rgba(0, 0, 0, 0.82)",
    paddingHorizontal: 8,
    paddingBottom: 8,
  },
  panel: {
    flex: 1,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 6,
  },
  title: {
    color: "#FFFFFF",
    fontSize: 11,
    fontFamily: "Menlo",
    flexShrink: 1,
  },
  hideButton: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 4,
    backgroundColor: "rgba(255, 255, 255, 0.15)",
  },
  hideText: {
    color: "#FFFFFF",
    fontSize: 11,
  },
  scroll: {
    maxHeight: "100%",
  },
  scrollContent: {
    paddingBottom: 8,
  },
  line: {
    color: "#EEEEEE",
    fontSize: 10,
    fontFamily: "Menlo",
    lineHeight: 14,
  },
});
`;

// v0.20.0+ only: overlay the startup-stall diagnostics component on the splash screen.
function patchStartupStallDiagnostics(srcRoot) {
  const splashPath = path.join(srcRoot, "screens", "startup-splash-screen.tsx");
  if (!fs.existsSync(splashPath)) {
    console.log("[hybrid] skip startup stall diagnostics: packages/app/src/screens/startup-splash-screen.tsx not found");
    return;
  }
  const diagPath = path.join(srcRoot, "diagnostics", "startup-stall.tsx");
  if (!fs.existsSync(diagPath)) {
    fs.mkdirSync(path.dirname(diagPath), { recursive: true });
    fs.writeFileSync(diagPath, STARTUP_STALL_DIAGNOSTICS_SOURCE, "utf8");
    console.log(`[hybrid] Applied startup stall diagnostics component -> ${path.relative(repoDir, diagPath)}`);
  } else {
    console.log(`[hybrid] Already applied startup stall diagnostics component -> ${path.relative(repoDir, diagPath)}`);
  }
  patchStrictFile(
    splashPath,
    "PaseoStartupStallDiagnostics",
    [
      [
        `import { CODE_SURFACE_DATASET } from "@/styles/code-surface";`,
        `import { CODE_SURFACE_DATASET } from "@/styles/code-surface";
// [paseo-ios15] startup stall diagnostics overlay (v0.20.0 hybrid)
import { PaseoStartupStallDiagnostics } from "@/diagnostics/startup-stall";`,
        "diagnostics import",
      ],
      [
        `        <View style={styles.logo}>
          <LogoShimmer />
        </View>
      </TitlebarDragSurface>`,
        `        <View style={styles.logo}>
          <LogoShimmer />
        </View>
        <PaseoStartupStallDiagnostics />
      </TitlebarDragSurface>`,
        "splash overlay",
      ],
      [
        `      </ScrollView>
    </TitlebarDragSurface>
  );
}`,
        `      </ScrollView>
      <PaseoStartupStallDiagnostics />
    </TitlebarDragSurface>
  );
}`,
        "error-screen overlay",
      ],
    ],
    "startup stall diagnostics overlay"
  );
}

function patchSvgPreviewSupport(srcRoot) {
  const svgPreviewSrc = path.join(HYBRID_PATCHES_DIR, "svg-preview.tsx");
  if (!fs.existsSync(svgPreviewSrc)) {
    throw new Error(`[hybrid] Missing SVG preview patch asset: ${svgPreviewSrc}`);
  }
  const svgPreviewDest = path.join(srcRoot, "file-panels", "svg-preview.tsx");
  fs.mkdirSync(path.dirname(svgPreviewDest), { recursive: true });
  fs.copyFileSync(svgPreviewSrc, svgPreviewDest);
  console.log(`[hybrid] Wrote SVG preview -> ${path.relative(repoDir, svgPreviewDest)}`);

  const builtinPath = path.join(srcRoot, "file-panels", "builtin.tsx");
  const builtinSrcV0200 = fs
    .readFileSync(builtinPath, "utf8")
    .replace(/\r\n/g, "\n")
    .includes("import type { BuiltinFilePanelProps }");
  const builtinEdits = [
      [
        'import { useCallback, useState } from "react";',
        'import { useCallback, useEffect, useState } from "react";',
        "react useEffect import",
      ],
      [
        'import { ZoomableImage } from "@/components/zoomable-viewport/image";',
        'import { useTranslation } from "react-i18next";\nimport { ZoomableImage } from "@/components/zoomable-viewport/image";\nimport { isWeb } from "@/constants/platform";',
        "useTranslation and isWeb imports",
      ],
      [
        'import { FileHtmlPreview } from "./html-preview";',
        'import { FileHtmlPreview } from "./html-preview";\nimport { FileSvgPreview } from "./svg-preview";',
        "FileSvgPreview import",
      ],
      [
        `/** The page owns its scrolling, so there is no ScrollView around it. */
function HtmlPreview({ text }: TextFilePreviewProps) {
  return (
    <View style={styles.container}>
      <FileHtmlPreview html={text} testID="file-html-preview" />
    </View>
  );
}

function ImagePanel({ file }: PluginFilePanelProps) {
  const url = useFileUrl(file);
  if (url.status === "loading") return <FilePanelLoading />;
  if (url.status === "error") return <FilePanelError message={url.error.message} />;
  return <ZoomableImage uri={url.url} testID="image-file-preview" />;
}`,
        `/** The page owns its scrolling, so there is no ScrollView around it. */
function HtmlPreview({ text }: TextFilePreviewProps) {
  return (
    <View style={styles.container}>
      <FileHtmlPreview html={text} testID="file-html-preview" />
    </View>
  );
}

// [paseo-ios15] render SVG natively inside a sandboxed WKWebView with Preview/Source toggle
function SvgPreview({ text }: TextFilePreviewProps) {
  return (
    <View style={styles.container}>
      <FileSvgPreview svg={text} testID="file-svg-preview" />
    </View>
  );
}

function isSvgFile(file: PluginFilePanelProps["file"]): boolean {
  return (
    file.extension.toLowerCase() === "svg" ||
    file.mimeType.toLowerCase().includes("svg")
  );
}

function RasterImagePanel({ file }: PluginFilePanelProps) {
  const url = useFileUrl(file);
  const { t } = useTranslation();
  const [failed, setFailed] = useState(false);
  const readyUrl = url.status === "ready" ? url.url : null;
  useEffect(() => {
    setFailed(false);
  }, [readyUrl]);
  const handleError = useCallback(() => setFailed(true), []);
  if (url.status === "loading") return <FilePanelLoading />;
  if (url.status === "error") return <FilePanelError message={url.error.message} />;
  if (failed) return <FilePanelError message={t("panels.file.failedToLoad")} />;
  return <ZoomableImage uri={url.url} onError={handleError} testID="image-file-preview" />;
}

function ImagePanel(props: PluginFilePanelProps) {
  if (!isWeb && isSvgFile(props.file)) {
    return <TextFilePanel {...props} preview={SvgPreview} />;
  }
  return <RasterImagePanel {...props} />;
}`,
        "SvgPreview + RasterImagePanel + ImagePanel dispatcher",
      ],
  ];
  // v0.20.0 renamed the built-in panel prop type to BuiltinFilePanelProps. Keep the v0.19.1
  // anchors literal and only retarget them when the new type is present, so both versions
  // still require an exact single match (no patch is ever made skippable).
  if (builtinSrcV0200) {
    for (const edit of builtinEdits) {
      edit[0] = edit[0].replace(/PluginFilePanelProps/g, "BuiltinFilePanelProps");
      edit[1] = edit[1].replace(/PluginFilePanelProps/g, "BuiltinFilePanelProps");
    }
  }
  patchStrictFile(
    builtinPath,
    "./svg-preview",
    builtinEdits,
    "SVG preview panel + raster error fallback"
  );

  const zoomableImagePath = path.join(srcRoot, "components", "zoomable-viewport", "image.tsx");
  const zoomableSrc = fs.readFileSync(zoomableImagePath, "utf8").replace(/\r\n/g, "\n");
  // v0.20.0 already imports Platform (Android contentFit fix). Keep the edit strict with an
  // identity replacement so a correct single match is still required, rather than dropping it.
  const platformAlreadyImported = /import\s*\{[^}]*\bPlatform\b[^}]*\}\s*from\s*"react-native"/.test(
    zoomableSrc
  );
  const zoomableEdits = [
      ...(platformAlreadyImported
        ? [
      [
        'import { Platform, View, type StyleProp, type ViewStyle } from "react-native";',
        'import { Platform, View, type StyleProp, type ViewStyle } from "react-native";',
        "Platform import (already upstream in v0.20.0)",
      ],
        ]
        : [
      [
        'import { View, type StyleProp, type ViewStyle } from "react-native";',
        'import { Platform, View, type StyleProp, type ViewStyle } from "react-native";',
        "Platform import",
      ],
        ]),
      [
        "// Expo Image draws SVG as well as raster images; React Native's Image cannot draw SVG on native.\nconst ViewportImage = withUnistyles(Image);",
        `// Expo Image draws SVG as well as raster images; React Native's Image cannot draw SVG on native.
const ViewportImage = withUnistyles(Image);

// [paseo-ios15] block native SVG rendering in expo-image (SDWebImageSVGCoder/CoreSVG crashes on iOS 15)
function isSvgUri(uri: string): boolean {
  const trimmed = uri.trim();
  if (/^data:image\\/svg\\+xml(?:[;,]|$)/i.test(trimmed)) return true;
  const clean = trimmed.split(/[?#]/, 1)[0] ?? "";
  return clean.toLowerCase().endsWith(".svg");
}`,
        "isSvgUri helper",
      ],
      [
        `  const handleLoad = useCallback(() => setPaintedUri(uri), [uri]);

  useEffect(() => {
    if (contentSize) return;`,
        `  const handleLoad = useCallback(() => setPaintedUri(uri), [uri]);
  const blockedSvg = Platform.OS !== "web" && isSvgUri(uri);

  useEffect(() => {
    if (blockedSvg) {
      let active = true;
      queueMicrotask(() => {
        if (active) onError?.();
      });
      return () => {
        active = false;
      };
    }
    if (contentSize) return;`,
        "blockedSvg guard in useEffect",
      ],
      [
        `  }, [contentSize, onError, uri]);

  // Paint nothing until the image can be fitted: an unfitted image fills the whole area for the
  // frames before the size arrives, then jumps to its fitted box. Then keep the viewport, toolbar
  // included, hidden until the image itself has loaded, so they appear together.
  if (!resolvedSize) {`,
        `  }, [blockedSvg, contentSize, onError, uri]);

  // Paint nothing until the image can be fitted: an unfitted image fills the whole area for the
  // frames before the size arrives, then jumps to its fitted box. Then keep the viewport, toolbar
  // included, hidden until the image itself has loaded, so they appear together.
  if (blockedSvg || !resolvedSize) {`,
        "blockedSvg guard in render and deps",
      ],
  ];
  patchStrictFile(
    zoomableImagePath,
    "[paseo-ios15] block native SVG rendering",
    zoomableEdits,
    "ZoomableImage native SVG block"
  );
}

function patchDetailsSheetKeyboard(srcRoot) {
  const filePath = path.join(srcRoot, "components", "details-sheet.tsx");
  if (!fs.existsSync(filePath)) {
    console.warn("[hybrid] WARN skip DetailsSheet keyboard dismiss: components/details-sheet.tsx not found");
    return;
  }
  let src = fs.readFileSync(filePath, "utf8").replace(/\r\n/g, "\n");
  if (src.includes("hybrid: dismiss the keyboard")) return;
  const edits = [
    ['import { useMemo, type ReactNode } from "react";', 'import { useEffect, useMemo, type ReactNode } from "react";'],
    ['import { View, useWindowDimensions } from "react-native";', 'import { Keyboard, Platform, View, useWindowDimensions } from "react-native";'],
    [
      "  const insets = useSafeAreaInsets();\n",
      `  const insets = useSafeAreaInsets();
  // iOS 15 hybrid: dismiss the keyboard when the sheet opens, as AdaptiveModalSheet does, so the
  // composer's keyboard doesn't stay up over the sheet.
  useEffect(() => {
    if (open && Platform.OS !== "web") Keyboard.dismiss();
  }, [open]);
`,
    ],
  ];
  const missing = edits.filter(([target]) => !src.includes(target));
  if (missing.length > 0) {
    console.warn(`[hybrid] WARN skip DetailsSheet keyboard dismiss: ${missing.length} target(s) not found`);
    return;
  }
  for (const [target, replacement] of edits) src = src.replace(target, replacement);
  fs.writeFileSync(filePath, src, "utf8");
  console.log("[hybrid] Patched DetailsSheet keyboard dismiss on open (3 edit(s)) -> components/details-sheet.tsx");
}

function patchHostPasswordPrompt(srcRoot) {
  // v0.20.0+ ships an equivalent upstream fix: HostRefusalSheet (password field + inline
  // wrong-password error), HostRefusalSheetHost mounted in app/_layout.tsx, HostRefusalAlert on
  // both the agent-unavailable state and the host settings connection error, and
  // useHostRefusalAction("enter_password") -> openHostRefusalSheet -> submitHostPassword ->
  // HostRuntimeStore.setHostPassword(). Adding our R5 sheet on top would double up the UI.
  if (fs.existsSync(path.join(srcRoot, "hosts", "host-refusal-sheet.tsx"))) {
    console.log(
      "[skip-upstream-fixed] host password prompt (R7/R11): upstream v0.20.0 HostRefusalSheet + HostRefusalAlert already provide password entry on the agent screen, host settings page and globally"
    );
    return;
  }
  const runtimePath = path.join(srcRoot, "runtime", "host-runtime.ts");
  const runtimeSrc = fs.existsSync(runtimePath) ? fs.readFileSync(runtimePath, "utf8") : "";
  if (!runtimeSrc.includes("authFailureReason") || !runtimeSrc.includes("async setHostPassword(")) {
    console.log("[hybrid] host-runtime has no authFailureReason/setHostPassword; skipping host password prompt");
    return;
  }
  const promptPath = path.join(srcRoot, "hosts", "host-password-prompt.tsx");
  fs.mkdirSync(path.dirname(promptPath), { recursive: true });
  // In-app sheet (same look as the pairing-link password field), kept as a real .tsx file.
  fs.copyFileSync(path.join(HYBRID_PATCHES_DIR, "host-password-prompt.tsx"), promptPath);
  console.log(`[hybrid] Wrote host password prompt -> ${path.relative(repoDir, promptPath)}`);

  // All edits of one file apply together or not at all (a half-patched file could reference
  // `authFailure` without defining it). The import is added only when the file was patched.
  const patchFileAtomic = (filePath, label, names, edits) => {
    if (!fs.existsSync(filePath)) {
      console.warn(`[hybrid] WARN skip host password prompt in ${label}: file not found`);
      return;
    }
    let src = fs.readFileSync(filePath, "utf8").replace(/\r\n/g, "\n");
    if (src.includes("@/hosts/host-password-prompt")) return;
    const missing = edits.filter(([target]) => !src.includes(target)).map(([, , sub]) => sub);
    if (missing.length > 0) {
      console.warn(`[hybrid] WARN skip host password prompt in ${label}: target(s) not found: ${missing.join(", ")}`);
      return;
    }
    for (const [target, replacement] of edits) src = src.replace(target, replacement);
    src = `import { ${names.join(", ")} } from "@/hosts/host-password-prompt";\n` + src;
    fs.writeFileSync(filePath, src, "utf8");
    console.log(`[hybrid] Patched host password prompt (${edits.length} edit(s)) -> ${label}`);
  };

  // a) Root watcher: prompt as soon as any saved host is rejected for its password.
  const layoutPath = path.join(srcRoot, "app", "_layout.tsx");
  patchFileAtomic(layoutPath, "app/_layout.tsx", ["HostPasswordPromptWatcher"], [
    [
      "        <OpenProjectListener />\n",
      "        <OpenProjectListener />\n        <HostPasswordPromptWatcher />\n",
      "AppShell HostPasswordPromptWatcher",
    ],
  ]);

  // b) Agent screen: say "needs password" instead of "reconnecting", with a button.
  const panelPath = path.join(srcRoot, "panels", "agent-panel.tsx");
  patchFileAtomic(
    panelPath,
    "panels/agent-panel.tsx",
    ["HostPasswordButton", "hostAuthMessage", "hostAuthTitle", "useHostAuthFailure"],
    [
      [
        `      <AgentSessionUnavailableState
        serverLabel={serverLabel}`,
        `      <AgentSessionUnavailableState
        serverId={connectionServerId}
        serverLabel={serverLabel}`,
        "serverId prop",
      ],
      [
        `function AgentSessionUnavailableState({
  serverLabel,`,
        `function AgentSessionUnavailableState({
  serverId = null,
  serverLabel,`,
        "serverId param",
      ],
      [
        `}: {
  serverLabel: string;
  connectionStatus: HostRuntimeConnectionStatus;`,
        `}: {
  serverId?: string | null;
  serverLabel: string;
  connectionStatus: HostRuntimeConnectionStatus;`,
        "serverId type",
      ],
      [
        `  t: TFunction;
}) {
  if (isUnknownDaemon) {`,
        `  t: TFunction;
}) {
  const authFailure = useHostAuthFailure(serverId);
  if (isUnknownDaemon) {`,
        "useHostAuthFailure",
      ],
      [
        `            <Text style={styles.offlineTitle}>
              {t("agentPanel.unavailable.reconnectingTo", { serverLabel })}
            </Text>
            <Text style={styles.offlineDescription}>
              {t("agentPanel.unavailable.showAgainWhenReachable")}
            </Text>
            {lastError ? <Text style={styles.offlineDetails}>{lastError}</Text> : null}`,
        `            <Text style={styles.offlineTitle}>
              {authFailure
                ? hostAuthTitle(authFailure, serverLabel)
                : t("agentPanel.unavailable.reconnectingTo", { serverLabel })}
            </Text>
            <Text style={styles.offlineDescription}>
              {authFailure
                ? hostAuthMessage(authFailure)
                : t("agentPanel.unavailable.showAgainWhenReachable")}
            </Text>
            {lastError ? <Text style={styles.offlineDetails}>{lastError}</Text> : null}
            {authFailure && serverId ? (
              <HostPasswordButton serverId={serverId} serverLabel={serverLabel} />
            ) : null}`,
        "password-required title + button",
      ],
    ]
  );

  // c) Host settings: replace "remove and re-add the host" with an inline password button.
  const hostPagePath = path.join(srcRoot, "screens", "settings", "host-page.tsx");
  patchFileAtomic(hostPagePath, "screens/settings/host-page.tsx", ["HostPasswordButton", "hostAuthMessage"], [
    [
      `        description={snapshot?.authFailureReason ? t("settings.host.password.guidance") : undefined}
        testID="host-connection-error"
      />`,
      `        description={snapshot?.authFailureReason ? hostAuthMessage(snapshot.authFailureReason) : undefined}
        testID="host-connection-error"
      />
      {snapshot?.authFailureReason ? <HostPasswordButton serverId={serverId} /> : null}`,
      "HostConnectionError password button",
    ],
  ]);
}

const HYBRID_TRANSLATE_IOS_SOURCE = `import { Fragment, useMemo, useRef, type ReactNode } from "react";
import { View, type ViewProps, type ViewStyle } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { KeyboardTranslationContext, useKeyboardShift, type WindowRect } from "./context";
import { resolveKeyboardLift } from "./policy";

// iOS 15 hybrid (Expo 54 / RN 0.81.5): Reanimated driver instead of the RN 0.86 native-driver
// RestingFrame, see scripts/patch-v0120-ios15.mjs step 17.

interface KeyboardTranslateViewProps extends ViewProps {
  children: ReactNode;
  enabled?: boolean;
  /** Space below the view's resting position that the keyboard may fill before the view moves. */
  bottomClearance?: number;
  /**
   * Distance the view rises beyond the keyboard's overlap of the safe area, so content
   * resting on the safe-area boundary keeps this gap above the open keyboard.
   */
  keyboardGap?: number;
}

// Out of flow, zero-size, at the parent's origin. The parent never moves with the keyboard, so its
// window position is the frame's untranslated reference point.
const PROBE_STYLE: ViewStyle = {
  position: "absolute",
  top: 0,
  left: 0,
  width: 0,
  height: 0,
  opacity: 0,
};

function measureProbeInWindow(probe: View): Promise<{ x: number; y: number }> {
  return new Promise((resolve) => {
    probe.measureInWindow((x, y) => resolve({ x, y }));
  });
}

// Fabric's view.measure() origin and measureLayout() both ignore transforms.
function measureFrameOrigin(frame: View): Promise<{ x: number; y: number }> {
  return new Promise((resolve) => {
    frame.measure((x, y) => resolve({ x, y }));
  });
}

function measureInFrame(frame: View, element: View): Promise<WindowRect | null> {
  return new Promise((resolve) => {
    element.measureLayout(
      frame,
      (x, y, width, height) => resolve({ x, y, width, height }),
      () => resolve(null),
    );
  });
}

function measureAtRestFromProbe(
  probe: View,
  frame: View,
  element: View,
): Promise<WindowRect | null> {
  return Promise.all([
    measureProbeInWindow(probe),
    measureFrameOrigin(frame),
    measureInFrame(frame, element),
  ]).then(([parent, origin, rect]) =>
    rect
      ? {
          x: parent.x + origin.x + rect.x,
          y: parent.y + origin.y + rect.y,
          width: rect.width,
          height: rect.height,
        }
      : null,
  );
}

export function KeyboardTranslateView({
  children,
  enabled = true,
  bottomClearance = 0,
  keyboardGap = 0,
  style,
  ...props
}: KeyboardTranslateViewProps) {
  const { shift } = useKeyboardShift();
  const frameRef = useRef<View>(null);
  const probeRef = useRef<View>(null);
  const translation = useMemo(
    () => ({ enabled, bottomClearance, keyboardGap }),
    [bottomClearance, enabled, keyboardGap],
  );
  const scope = useMemo(
    () => ({
      translation,
      measureAtRest: (element: View): Promise<WindowRect | null> => {
        const frame = frameRef.current;
        const probe = probeRef.current;
        if (!frame || !probe) return Promise.resolve(null);
        return measureAtRestFromProbe(probe, frame, element);
      },
    }),
    [translation],
  );
  const keyboardStyle = useAnimatedStyle(
    () => ({
      transform: [{ translateY: -resolveKeyboardLift({ shift: shift.value, ...translation }) }],
    }),
    [translation],
  );

  return (
    <Fragment>
      <View ref={probeRef} collapsable={false} pointerEvents="none" style={PROBE_STYLE} />
      <Animated.View ref={frameRef} style={[style, keyboardStyle]} {...props}>
        <KeyboardTranslationContext.Provider value={scope}>
          {children}
        </KeyboardTranslationContext.Provider>
      </Animated.View>
    </Fragment>
  );
}
`;

function patchHybridSourceSoft(filePath, target, replacement, label) {
  if (!fs.existsSync(filePath)) {
    console.warn(`[hybrid] WARN skip ${label}: ${path.relative(repoDir, filePath)} not found`);
    return;
  }
  const src = fs.readFileSync(filePath, "utf8").replace(/\r\n/g, "\n");
  if (!src.includes(target)) {
    console.warn(`[hybrid] WARN skip ${label}: target not found in ${path.relative(repoDir, filePath)}`);
    return;
  }
  fs.writeFileSync(filePath, src.replace(target, replacement), "utf8");
  console.log(`[hybrid] Patched ${label} -> ${path.relative(repoDir, filePath)}`);
}

function patchAppConfig() {
  const configPath = path.join(appDir, "app.config.js");
  let src = fs.readFileSync(configPath, "utf8");

  // Do NOT set ios.deploymentTarget < 15.1 in expo-build-properties because
  // expo-build-properties validates >= 15.1 during prebuild. We lower Podfile/pbxproj in post-prebuild.
  // Allow LAN HTTP/WebSocket in iOS ATS + add Local Network usage description
  if (!src.includes("NSAppTransportSecurity")) {
    src = src.replace(
      /ITSAppUsesNonExemptEncryption:\s*false,/,
      `ITSAppUsesNonExemptEncryption: false,\n        NSAppTransportSecurity: { NSAllowsArbitraryLoads: true, NSAllowsLocalNetworking: true },\n        NSLocalNetworkUsageDescription: "Paseo connects to your local daemon over LAN.",`
    );
  }

  // Strip Expo 57-only config keys when running on Expo 54
  src = src.replace(/\s*ios:\s*\{\s*enableSceneSupport:\s*true\s*\},\n?/g, "\n");
  src = src.replace(/\s*autolinkingModuleResolution:\s*true,\n?/g, "\n");
  // v0.19.0+: `ios.icon` points at an Icon Composer `.icon` bundle (Liquid Glass, needs Xcode 26 actool).
  // CI builds with Xcode 16.4, so drop it and let iOS fall back to the top-level PNG `icon`.
  src = src.replace(/\r?\n[ \t]*icon:\s*["'][^"'\r\n]+\.icon["'],[ \t]*(?=\r?\n)/g, "");

  fs.writeFileSync(configPath, src, "utf8");
  console.log(`[patch] Updated ${configPath} (ATS enabled; Expo 57-only flags stripped; deployment target will be lowered post-prebuild)`);
}

function patchReactNativeMinIos() {
  // 1. Patch all React Native CocoaPods Ruby scripts defining min_ios_version_supported (including helpers.rb!)
  function walkRb(dir, depth = 0) {
    if (depth > 5 || !fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walkRb(full, depth + 1);
      } else if (ent.name.endsWith(".rb")) {
        const src = fs.readFileSync(full, "utf8");
        if (!/min_ios_version_supported|MIN_IOS_VERSION_SUPPORTED/i.test(src)) continue;
        const updated = src
          .replace(/(def\s+(?:self\.)?min_ios_version_supported[^\n]*\n\s*(?:return\s+)?['"])([0-9.]+)(['"])/gm, `$1${targetVersion}$3`)
          .replace(/(MIN_IOS_VERSION_SUPPORTED\s*=\s*['"])([0-9.]+)(['"])/g, `$1${targetVersion}$3`);
        if (updated !== src) {
          fs.writeFileSync(full, updated, "utf8");
          console.log(`[patch] Lowered min_ios_version_supported in ${path.relative(repoDir, full)} -> ${targetVersion}`);
        }
      }
    }
  }
  walkRb(path.join(repoDir, "node_modules", "react-native", "scripts"));
  walkRb(path.join(appDir, "node_modules", "react-native", "scripts"));

  // 2. Patch any JS/TS codegen templates in react-native that hardcode '15.1' for generated podspecs
  const codegenDir = path.join(repoDir, "node_modules", "@react-native", "codegen");
  function walkJs(dir, depth = 0) {
    if (depth > 5 || !fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walkJs(full, depth + 1);
      else if (ent.name.endsWith(".js") || ent.name.endsWith(".rb")) {
        const src = fs.readFileSync(full, "utf8");
        if (src.includes("ios") && /(15\.[1-9]|1[6-9](?:\.[0-9]+)?)/.test(src)) {
          const updated = src.replace(/(:ios\s*=>\s*['"])(15\.[1-9]|1[6-9](?:\.[0-9]+)?)(['"])/g, `$1${targetVersion}$3`);
          if (updated !== src) {
            fs.writeFileSync(full, updated, "utf8");
            console.log(`[patch] Lowered codegen template in ${path.relative(repoDir, full)} -> ${targetVersion}`);
          }
        }
      }
    }
  }
  walkJs(codegenDir);

  // 3. Lower any podspecs under packages/ or node_modules/ (root & app-local) that hardcode :ios => '15.1+'
  function walkPodspecs(dir, depth = 0) {
    if (depth > 6 || !fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (ent.name === ".git" || ent.name === "build" || ent.name === "Pods") continue;
        walkPodspecs(full, depth + 1);
      } else if (ent.name.endsWith(".podspec")) {
        let content = fs.readFileSync(full, "utf8");
        const lines = content.split("\n");
        let changed = false;
        const patchedLines = lines.map((line) => {
          if (/(ios|platform|deployment)/i.test(line)) {
            const next = line.replace(/(['"])(15\.[1-9]|1[6-9](?:\.[0-9]+)?)\1/g, `$1${targetVersion}$1`);
            if (next !== line) {
              changed = true;
              return next;
            }
          }
          return line;
        });
        if (changed) {
          fs.writeFileSync(full, patchedLines.join("\n"), "utf8");
          console.log(`[patch] Lowered podspec iOS floor in ${path.relative(repoDir, full)} -> ${targetVersion}`);
        }
      }
    }
  }
  walkPodspecs(path.join(repoDir, "packages"));
  walkPodspecs(path.join(repoDir, "node_modules"));
  walkPodspecs(path.join(appDir, "node_modules"));

  // 4. Lower SwiftPM Package.swift iOS platform floor & expo-modules-jsi build script deployment targets
  function walkSwiftPM(dir, depth = 0) {
    if (depth > 5 || !fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (ent.name === ".git" || ent.name === "DerivedData" || ent.name === ".build") continue;
        walkSwiftPM(full, depth + 1);
      } else if (ent.name === "Package.swift") {
        const src = fs.readFileSync(full, "utf8");
        const updated = src
          .replace(/\.iOS\(\s*\.v1[6-9]\s*\)/g, `.iOS(.v15)`)
          .replace(/\.iOS\(\s*["'](15\.[1-9]|1[6-9](?:\.[0-9]+)?)["']\s*\)/g, `.iOS("${targetVersion}")`);
        if (updated !== src) {
          fs.writeFileSync(full, updated, "utf8");
          console.log(`[patch] Lowered Package.swift iOS floor in ${path.relative(repoDir, full)} -> ${targetVersion}`);
        }
      } else if (ent.name.endsWith(".sh") && full.includes("expo-modules-jsi")) {
        const src = fs.readFileSync(full, "utf8");
        const updated = src.replace(/(IPHONEOS_DEPLOYMENT_TARGET=)(['"]?)(15\.[1-9]|1[6-9](?:\.[0-9]+)?)\2/g, `$1$2${targetVersion}$2`);
        if (updated !== src) {
          fs.writeFileSync(full, updated, "utf8");
          console.log(`[patch] Lowered deployment target in ${path.relative(repoDir, full)} -> ${targetVersion}`);
        }
      }
    }
  }
  walkSwiftPM(path.join(repoDir, "node_modules", "expo-modules-jsi"));
  walkSwiftPM(path.join(repoDir, "node_modules", "expo-modules-core"));
  walkSwiftPM(path.join(repoDir, "node_modules", "expo"));
  walkSwiftPM(path.join(appDir, "ios"));
}

function patchPodsAndPodfile() {
  const iosDir = path.join(appDir, "ios");
  const podfilePath = path.join(iosDir, "Podfile");
  const propsPath = path.join(iosDir, "Podfile.properties.json");

  if (fs.existsSync(propsPath)) {
    const props = JSON.parse(fs.readFileSync(propsPath, "utf8"));
    props["ios.deploymentTarget"] = targetVersion;
    // Keep default prebuilt React.framework + ReactNativeDependencies.framework (proven working on iOS 15.0.2 in v0.12.0!)
    delete props["ios.buildReactNativeFromSource"];
    fs.writeFileSync(propsPath, JSON.stringify(props, null, 2) + "\n", "utf8");
    console.log(`[patch] Updated Podfile.properties.json -> ios.deploymentTarget=${targetVersion} (using prebuilt React.framework like v0.12.0)`);
  }

  if (fs.existsSync(podfilePath)) {
    let podfile = fs.readFileSync(podfilePath, "utf8");

    // Monkey-patch top-level ::Pod::Specification#deployment_target so ANY local/remote spec > targetVersion clamps to targetVersion
    const specClampHeader = `# [paseo-ios15-spec-clamp]
::Pod::Specification.class_eval do
  if method_defined?(:deployment_target) && !method_defined?(:__orig_paseo_deployment_target)
    alias_method :__orig_paseo_deployment_target, :deployment_target
    def deployment_target(platform_name)
      val = __orig_paseo_deployment_target(platform_name)
      if platform_name.to_sym == :ios && val && Gem::Version.new(val.to_s) > Gem::Version.new('${targetVersion}')
        return '${targetVersion}'
      end
      val
    end
  end
end

`;
    if (!podfile.includes("[paseo-ios15-spec-clamp]")) {
      podfile = specClampHeader + podfile;
    }

    // Force top-level platform :ios to targetVersion (covers podfile_properties, min_ios_version_supported, or hardcoded versions)
    podfile = podfile.replace(
      /^platform\s+:ios\s*,.*$/m,
      `platform :ios, '${targetVersion}'`
    );

    // Inject post_install clamping for all pod targets & unsigned builds
    const clampSnippet = `
    # [paseo-ios15-patch] Clamp all targets to iOS ${targetVersion} & disable code signing
    installer.pods_project.targets.each do |t|
      t.build_configurations.each do |cfg|
        cfg.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '${targetVersion}'
        cfg.build_settings['CODE_SIGNING_ALLOWED'] = 'NO'
        cfg.build_settings['CODE_SIGNING_REQUIRED'] = 'NO'
        cfg.build_settings['CODE_SIGN_IDENTITY'] = ''
      end
    end
    installer.generated_projects.each do |proj|
      proj.targets.each do |t|
        t.build_configurations.each do |cfg|
          cfg.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '${targetVersion}'
        end
      end
    end
`;

    if (!podfile.includes("[paseo-ios15-patch]")) {
      if (podfile.includes("post_install do |installer|")) {
        podfile = podfile.replace(
          "post_install do |installer|",
          `post_install do |installer|${clampSnippet}`
        );
      } else {
        podfile += `\npost_install do |installer|${clampSnippet}end\n`;
      }
    }

    fs.writeFileSync(podfilePath, podfile, "utf8");
    console.log(`[patch] Updated ${podfilePath} -> platform :ios, '${targetVersion}' + post_install clamp`);
  }

  // Clamp PBXProj deployment target too
  const xcodeprojs = fs.existsSync(iosDir)
    ? fs.readdirSync(iosDir).filter((f) => f.endsWith(".xcodeproj"))
    : [];
  for (const proj of xcodeprojs) {
    const pbx = path.join(iosDir, proj, "project.pbxproj");
    if (!fs.existsSync(pbx)) continue;
    let content = fs.readFileSync(pbx, "utf8");
    content = content.replace(/IPHONEOS_DEPLOYMENT_TARGET = [0-9.]+;/g, `IPHONEOS_DEPLOYMENT_TARGET = ${targetVersion};`);
    fs.writeFileSync(pbx, content, "utf8");
    console.log(`[patch] Clamped IPHONEOS_DEPLOYMENT_TARGET in ${pbx} -> ${targetVersion}`);
  }
}

function replaceExact(filePath, target, replacement, label) {
  let src = fs.readFileSync(filePath, "utf8");
  const normalizedTarget = target.replace(/\r\n/g, "\n");
  const normalizedSrc = src.replace(/\r\n/g, "\n");
  if (!normalizedSrc.includes(normalizedTarget)) {
    throw new Error(`[ui-patch] Target not found for ${label} in ${filePath}`);
  }
  const updated = normalizedSrc.replace(normalizedTarget, replacement);
  fs.writeFileSync(filePath, updated, "utf8");
  console.log(`[ui-patch] Applied ${label} -> ${path.relative(repoDir, filePath)}`);
}

function replaceOneOf(filePath, candidates, label) {
  let src = fs.readFileSync(filePath, "utf8");
  const normalizedSrc = src.replace(/\r\n/g, "\n");
  for (const { target, replacement } of candidates) {
    const normalizedTarget = target.replace(/\r\n/g, "\n");
    if (normalizedSrc.includes(normalizedTarget)) {
      const updated = normalizedSrc.replace(normalizedTarget, replacement);
      fs.writeFileSync(filePath, updated, "utf8");
      console.log(`[ui-patch] Applied ${label} -> ${path.relative(repoDir, filePath)}`);
      return;
    }
  }
  throw new Error(`[ui-patch] None of ${candidates.length} targets matched for ${label} in ${filePath}`);
}

function patchCompactMobileUI() {
  const srcRoot = path.join(appDir, "src");
  if (!fs.existsSync(srcRoot)) {
    console.log("[ui-patch] Skipping UI patch (packages/app/src not present)");
    return;
  }

  // 1. Tighter mobile header & footer constants
  const layoutFile = path.join(srcRoot, "constants", "layout.ts");
  replaceExact(layoutFile, "export const FOOTER_HEIGHT = 75;", "export const FOOTER_HEIGHT = 50;", "FOOTER_HEIGHT 75->50");
  replaceExact(
    layoutFile,
    "export const HEADER_INNER_HEIGHT_MOBILE = 56;",
    "export const HEADER_INNER_HEIGHT_MOBILE = 40;",
    "HEADER_INNER_HEIGHT_MOBILE 56->40"
  );
  replaceExact(
    layoutFile,
    "export const HEADER_TOP_PADDING_MOBILE = 8;",
    "export const HEADER_TOP_PADDING_MOBILE = 0;",
    "HEADER_TOP_PADDING_MOBILE 8->0"
  );

  // 2. Pull compact header closer to status bar (save dead gap under notch)
  const compactHeaderFile = path.join(srcRoot, "components", "headers", "compact-header.tsx");
  replaceOneOf(
    compactHeaderFile,
    [
      {
        target: "() => [styles.root, { paddingTop: insets.top + HEADER_TOP_PADDING_MOBILE }],",
        replacement: "() => [styles.root, { paddingTop: Math.max(0, insets.top - 4) + HEADER_TOP_PADDING_MOBILE }],",
      },
      {
        target: "paddingTop: insets.top + (usesTitlebarHeight ? 0 : HEADER_TOP_PADDING_MOBILE),",
        replacement: "paddingTop: Math.max(0, insets.top - 4) + (usesTitlebarHeight ? 0 : HEADER_TOP_PADDING_MOBILE),",
      },
    ],
    "CompactHeader top safe-area trim -4pt"
  );

  // 3. Shrink top floating header fade overhang so top 2 lines of messages are not washed out
  const floatingHeaderFile = path.join(srcRoot, "components", "floating-header", "index.tsx");
  replaceExact(floatingHeaderFile, "const FADE_OVERHANG = 48;", "const FADE_OVERHANG = 12;", "FADE_OVERHANG 48->12");
  replaceExact(
    floatingHeaderFile,
    "const FADE_SOLID_FRACTION = 0.57;",
    "const FADE_SOLID_FRACTION = 0.78;",
    "FADE_SOLID_FRACTION 0.57->0.78"
  );

  // 4. Trim excess bottom whitespace below assistant turn footer (32pt -> 8pt)
  const turnFooterFile = path.join(srcRoot, "agent-stream", "turn-footer.tsx");
  replaceExact(
    turnFooterFile,
    "export const TURN_FOOTER_BOTTOM_SPACING = SPACING[8];",
    "export const TURN_FOOTER_BOTTOM_SPACING = SPACING[2];",
    "TURN_FOOTER_BOTTOM_SPACING SPACING[8]->SPACING[2]"
  );
  replaceOneOf(
    turnFooterFile,
    [
      {
        target: "marginTop: theme.spacing[2] + 5,",
        replacement: "marginTop: theme.spacing[1.5],",
      },
      {
        target: "marginTop: theme.spacing[4] + theme.spacing[1],",
        replacement: "marginTop: theme.spacing[1.5],",
      },
    ],
    "turnFooterRow marginTop -> 6"
  );

  // 5. Tighten mobile chat horizontal padding slightly for wider reading width
  const streamViewFile = path.join(srcRoot, "agent-stream", "view.tsx");
  replaceExact(
    streamViewFile,
    `    paddingHorizontal: {
      xs: theme.spacing[3],
      md: theme.spacing[4],
    },`,
    `    paddingHorizontal: {
      xs: theme.spacing[1],
      md: theme.spacing[4],
    },`,
    "AgentStream listContentContainer.xs horizontal padding 12->4"
  );

  // 6. Compact composer outer padding (horizontal 16->8; bottom 16->4 in v0.12.0, dock-controlled in v0.18.2)
  const composerIndexFile = path.join(srcRoot, "composer", "index.tsx");
  replaceOneOf(
    composerIndexFile,
    [
      {
        target: `    paddingHorizontal: theme.spacing[4],
    paddingBottom: theme.spacing[4],`,
        replacement: `    paddingHorizontal: theme.spacing[2],
    paddingBottom: theme.spacing[1],`,
      },
      {
        target: `    overflow: "visible",
    paddingHorizontal: theme.spacing[4],`,
        replacement: `    overflow: "visible",
    paddingHorizontal: theme.spacing[2],`,
      },
    ],
    "Composer inputAreaContainer padding tighter"
  );

  // 7. Compact composer card inner spacing (minHeight 30->22, gap 12->4, vertical padding tighter)
  const composerInputFile = path.join(srcRoot, "composer", "input", "input.tsx");
  // v0.20.0 moved the native mobile minimum into the shared presentation capability
  // (constants/presentation.ts -> composerMinInputHeight); v0.19.1 keeps the local constant.
  const presentationFile = path.join(srcRoot, "constants", "presentation.ts");
  if (
    fs.existsSync(presentationFile) &&
    fs.readFileSync(presentationFile, "utf8").includes("composerMinInputHeight: input.isWeb ? 46 : 30,")
  ) {
    replaceExact(
      presentationFile,
      "composerMinInputHeight: input.isWeb ? 46 : 30,",
      "composerMinInputHeight: input.isWeb ? 46 : 22,",
      "MIN_INPUT_HEIGHT_MOBILE 30->22 (v0.20.0 composerMinInputHeight)"
    );
  } else {
    replaceExact(
      composerInputFile,
      "const MIN_INPUT_HEIGHT_MOBILE = 30;",
      "const MIN_INPUT_HEIGHT_MOBILE = 22;",
      "MIN_INPUT_HEIGHT_MOBILE 30->22"
    );
  }
  replaceOneOf(
    composerInputFile,
    [
      {
        target: `  inputWrapper: {
    flexShrink: 1,
    flexDirection: "column",
    gap: theme.spacing[3],`,
        replacement: `  inputWrapper: {
    flexShrink: 1,
    flexDirection: "column",
    gap: theme.spacing[1],`,
      },
      {
        target: `  inputWrapper: {
    ...(Platform.OS === "ios" ? { overflow: "hidden" as const } : {}),
    flexShrink: 1,
    flexDirection: "column",
    gap: theme.spacing[3],`,
        replacement: `  inputWrapper: {
    ...(Platform.OS === "ios" ? { overflow: "hidden" as const } : {}),
    flexShrink: 1,
    flexDirection: "column",
    gap: theme.spacing[1],`,
      },
    ],
    "Composer input card gap 12->4"
  );

  const toolbarRailsFile = path.join(srcRoot, "composer", "input", "toolbar-rails.ts");
  if (fs.existsSync(toolbarRailsFile)) {
    replaceExact(
      toolbarRailsFile,
      "touch: { top: 12, horizontal: 16, bottom: 4 },",
      "touch: { top: 6, horizontal: 12, bottom: 4 },",
      "Composer toolbar-rails touch padding tighter (top 12->6, horizontal 16->12)"
    );
  } else {
    replaceExact(
      composerInputFile,
      `    paddingTop: {
      xs: theme.spacing[2],
      md: theme.spacing[4],
    },
    // The button row bleeds 6px horizontally, so match its corner inset at the bottom.
    paddingBottom: {
      xs: theme.spacing[2],
      md: theme.spacing[3],
    },`,
      `    paddingTop: {
      xs: theme.spacing[1.5],
      md: theme.spacing[4],
    },
    // The button row bleeds 6px horizontally, so match its corner inset at the bottom.
    paddingBottom: {
      xs: theme.spacing[1.5],
      md: theme.spacing[3],
    },`,
      "Composer input card xs vertical padding 8->6"
    );
  }

  // 8. Trim bottom Home-Indicator dead gap in dock & match it in KeyboardTranslateView (+ KeyboardShiftProvider in v0.18.2)
  // so keyboard open/close remains flush with zero overlap or gap.
  const dockNativeFile = path.join(srcRoot, "composer", "dock", "index.native.tsx");
  replaceOneOf(
    dockNativeFile,
    [
      {
        target: ": [dockStyles.composer, { paddingBottom: insets.bottom }]",
        replacement: ": [dockStyles.composer, { paddingBottom: insets.bottom > 0 ? Math.max(0, insets.bottom - 14) : 0 }]",
      },
      {
        target: `  const placement = resolveComposerBottomPlacement({
    safeAreaBottom: insets.bottom,
    contentSpacing: SPACING[4],
  });`,
        replacement: `  const placement = resolveComposerBottomPlacement({
    safeAreaBottom: insets.bottom > 0 ? Math.max(0, insets.bottom - 14) : 0,
    contentSpacing: SPACING[1],
  });`,
      },
    ],
    "ComposerDock bottom safe-area trim -14pt"
  );

  const translateIosFile = path.join(srcRoot, "keyboard", "shift", "internal", "translate.ios.tsx");
  const translateIosNow = fs.readFileSync(translateIosFile, "utf8");
  if (translateIosNow.includes("iOS 15 hybrid (Expo 54 / RN 0.81.5): Reanimated driver")) {
    // Hybrid Reanimated driver reads the provider's `shift`, whose bottomInset is trimmed below.
    console.log("[ui-patch] KeyboardTranslateView iOS uses provider shift (-14pt applied in KeyboardShiftProvider)");
  } else {
    replaceExact(
      translateIosFile,
      "Animated.add(height, Animated.multiply(progress, insets.bottom))",
      "Animated.add(height, Animated.multiply(progress, insets.bottom > 0 ? Math.max(0, insets.bottom - 14) : 0))",
      "KeyboardTranslateView iOS bottomInset synced with dock (-14pt)"
    );
  }

  const shiftProviderFile = path.join(srcRoot, "keyboard", "shift", "internal", "provider.ts");
  if (fs.existsSync(shiftProviderFile)) {
    const providerSrc = fs.readFileSync(shiftProviderFile, "utf8");
    if (providerSrc.includes("const [targetShift, setTargetShift] = useState(0);")) {
      replaceExact(
        shiftProviderFile,
        `  const bottomInset = useSharedValue(insets.bottom);
  const isIos = Platform.OS === "ios";
  const isMoving = useSharedValue(false);
  const layoutShift = useSharedValue(0);
  const [targetShift, setTargetShift] = useState(0);
  useEffect(() => {
    bottomInset.value = insets.bottom;
  }, [bottomInset, insets.bottom]);`,
        `  const isIos = Platform.OS === "ios";
  const effectiveBottomInset = isIos && insets.bottom > 0 ? Math.max(0, insets.bottom - 14) : insets.bottom;
  const bottomInset = useSharedValue(effectiveBottomInset);
  const isMoving = useSharedValue(false);
  const layoutShift = useSharedValue(0);
  const [targetShift, setTargetShift] = useState(0);
  useEffect(() => {
    bottomInset.value = effectiveBottomInset;
  }, [bottomInset, effectiveBottomInset]);`,
        "KeyboardShiftProvider iOS bottomInset synced with dock (-14pt)"
      );
    }
  }

  // 9. Assistant markdown images: fit the box to the image instead of a fixed 320pt box.
  patchMarkdownImageFitHeight(srcRoot);
  // 10. ...and give that box its final height on the first layout (no jump while scrolling).
  patchMarkdownImageKnownSize(srcRoot);
}

// Upstream draws every block markdown image (tool screenshots included) in a fixed 320pt-tall
// box with resizeMode "contain". On a phone a wide screenshot is only ~200pt tall, so the box
// leaves big blank bands above and below it. `maxHeight` sizes the box as
// min(320, width * imageHeight / imageWidth) instead.
//
// `maxHeight` alone is not enough on iOS: Fabric measures markdown off the main thread
// (view-free measurement) with freshly created ENRMImageAttachments. Their downloader completes
// synchronously on cache hits and local files, but -handleLoadedImage: re-dispatches to main, so
// `originalImage` is still nil while the box is measured and the full 320pt fallback is reserved
// (blank space would just move below the image). The native edit records the image before that
// dispatch. That branch only runs synchronously inside -startDownloadingImage, which only -init
// calls, so no other thread can see the attachment yet; the main-thread block later assigns the
// same object (a no-op). Only boxes sized by maxHeight read `originalImage` during measurement.
//
// All-or-nothing: either both edits are applied or neither (the fixed 320pt box stays).
function patchMarkdownImageFitHeight(srcRoot) {
  const label = "Markdown image box fits the image (maxHeight 320)";
  const stylesFile = path.join(srcRoot, "components", "markdown", "styles.ts");
  const libDir = path.join(repoDir, "packages", "react-native-enriched-markdown");
  const attachmentFile = path.join(libDir, "ios", "attachments", "ENRMImageAttachment.m");
  const segmentedViewFile = path.join(libDir, "ios", "EnrichedMarkdown.mm");
  const normalizeFile = path.join(libDir, "src", "normalizeMarkdownStyle.ts");

  const styleTarget = `image: { ...block, height: 320, resizeMode: "contain", borderRadius: 8 },`;
  const styleReplacement = `image: { ...block, height: 320, maxHeight: 320, resizeMode: "contain", borderRadius: 8 },`;
  const nativeMarker = "[paseo-ios15] record the image for off-main measurement";
  const nativeTarget = `  if (!NSThread.isMainThread) {
    dispatch_async(dispatch_get_main_queue(), ^{ [self handleLoadedImage:image]; });
    return;
  }`;
  const nativeReplacement = `  if (!NSThread.isMainThread) {
    // ${nativeMarker}: only reached synchronously from
    // -startDownloadingImage inside -init, before any other thread can see this attachment.
    // View-free measurement then sizes maxHeight boxes from the real aspect ratio; the main-thread
    // block below assigns the same object again.
    if (!_originalImage) {
      _originalImage = image;
    }
    dispatch_async(dispatch_get_main_queue(), ^{ [self handleLoadedImage:image]; });
    return;
  }`;

  const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n") : null);
  const occurrences = (src, target) => src.split(target).length - 1;
  const stylesSrc = read(stylesFile);
  const nativeSrc = read(attachmentFile);
  const segmentedSrc = read(segmentedViewFile);
  const normalizeSrc = read(normalizeFile);

  const styleState =
    stylesSrc === null
      ? "missing"
      : stylesSrc.includes(styleReplacement)
        ? "done"
        : occurrences(stylesSrc, styleTarget) === 1
          ? "todo"
          : "unknown";
  const libSupportsMaxHeight =
    nativeSrc !== null &&
    nativeSrc.includes("if (self.cachedMaxHeight > 0) {") &&
    nativeSrc.includes("RCTUIImage *source = self.originalImage;") &&
    segmentedSrc !== null &&
    segmentedSrc.includes("- (void)imageAttachmentDidResolveLayout") &&
    normalizeSrc !== null &&
    normalizeSrc.includes("maxHeight");
  const nativeState =
    nativeSrc === null
      ? "missing"
      : nativeSrc.includes(nativeMarker)
        ? "done"
        : libSupportsMaxHeight && occurrences(nativeSrc, nativeTarget) === 1
          ? "todo"
          : "unknown";

  const usable = (state) => state === "todo" || state === "done";
  if (!usable(styleState) || !usable(nativeState)) {
    if (styleState === "done" || nativeState === "done") {
      throw new Error(
        `[ui-patch] ${label}: half applied (styles.ts ${styleState}, ENRMImageAttachment.m ${nativeState})`
      );
    }
    console.warn(
      `[ui-patch] SKIPPED ${label}: styles.ts ${styleState}, vendored ENRMImageAttachment.m ${nativeState} (fixed 320pt box kept)`
    );
    return;
  }
  if (nativeState === "todo") {
    fs.writeFileSync(attachmentFile, nativeSrc.replace(nativeTarget, nativeReplacement), "utf8");
  }
  if (styleState === "todo") {
    fs.writeFileSync(stylesFile, stylesSrc.replace(styleTarget, styleReplacement), "utf8");
  }
  console.log(
    `[ui-patch] Applied ${label} (styles.ts ${styleState}, ENRMImageAttachment.m ${nativeState}) -> ${path.relative(
      repoDir,
      stylesFile
    )}, ${path.relative(repoDir, attachmentFile)}`
  );
}

// R8: R7 sized the image box from the loaded image, so every remount (list recycling while
// scrolling, each streaming chunk) went: square pending placeholder (320pt) -> new attachment
// measured at the 320pt fallback -> shrink after load. The height bouncing made the chat flicker.
// Now the box height is known before the image loads:
//  - JS remembers each image's decoded size (Image.getSize already runs before an image is shown)
//    and appends it to the markdown image URL as "#paseo-size=WxH".
//  - The native attachment strips that fragment before loading and sizes the box as
//    min(320, width * h / w, h) (no upscaling of small images) from its very first layout.
//  - A remounted image whose size is known reserves its final box with a transparent pixel while
//    its file URL is re-acquired, instead of flashing the square pending placeholder.
//  - A never-seen image's pending placeholder is 16:9 instead of 320pt square, so its single
//    first-load change is small.
// All-or-nothing across the four files; requires the R7 maxHeight style.
function patchMarkdownImageKnownSize(srcRoot) {
  const label = "Markdown image box height known before load (#paseo-size)";
  const libDir = path.join(repoDir, "packages", "react-native-enriched-markdown");
  const files = {
    styles: path.join(srcRoot, "components", "markdown", "styles.ts"),
    images: path.join(srcRoot, "components", "markdown", "images.ts"),
    source: path.join(srcRoot, "components", "markdown", "source.ts"),
    renderer: path.join(srcRoot, "components", "markdown", "renderer.tsx"),
    native: path.join(libDir, "ios", "attachments", "ENRMImageAttachment.m"),
  };
  const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n") : null);
  const srcs = Object.fromEntries(Object.entries(files).map(([key, file]) => [key, read(file)]));
  if (!srcs.styles || !srcs.styles.includes("height: 320, maxHeight: 320,")) {
    console.warn(`[ui-patch] SKIPPED ${label}: R7 maxHeight image style not applied`);
    return;
  }

  const marker = "[paseo-ios15] known image size";
  const edits = {
    images: [
      {
        target: `export interface MarkdownImageContext {`,
        replacement: `// ${marker}: remember decoded image sizes so the native box gets its final height on the
// first layout (no 320pt-then-shrink jump while scrolling or streaming). The size rides on the
// image URL as a "#paseo-size=WxH" fragment that the native attachment strips before loading.
const MARKDOWN_IMAGE_SIZE_FRAGMENT = "#paseo-size=";
const MARKDOWN_IMAGE_SIZE_LIMIT = 1000;
const MARKDOWN_IMAGE_RESERVED =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const markdownImageSizes = new Map<string, { width: number; height: number }>();

function rememberMarkdownImageSize(key: string, width: number, height: number) {
  if (!(width > 0 && height > 0)) return;
  markdownImageSizes.delete(key);
  markdownImageSizes.set(key, {
    width: Math.max(1, Math.round(width)),
    height: Math.max(1, Math.round(height)),
  });
  if (markdownImageSizes.size > MARKDOWN_IMAGE_SIZE_LIMIT) {
    const oldest = markdownImageSizes.keys().next().value;
    if (oldest !== undefined) markdownImageSizes.delete(oldest);
  }
}

function withMarkdownImageSize(url: string, size: { width: number; height: number }) {
  return \`\${url}\${MARKDOWN_IMAGE_SIZE_FRAGMENT}\${size.width}x\${size.height}\`;
}

/** The pressed image URL without the size fragment; null for a layout-only placeholder. */
export function readPressedMarkdownImageUrl(url: string): string | null {
  const index = url.lastIndexOf(MARKDOWN_IMAGE_SIZE_FRAGMENT);
  const target = index >= 0 ? url.slice(0, index) : url;
  return target === MARKDOWN_IMAGE_RESERVED ? null : target;
}

export interface MarkdownImageContext {`,
      },
      {
        target: `  const sources = [...new Set(prepared.images.map((image) => image.source))];\n`,
        replacement: `  const sources = [...new Set(prepared.images.map((image) => image.source))];
  const sizeKeys = sources.map(
    (source) =>
      \`\${context.serverId ?? ""}|\${context.workspaceRoot ?? ""}|\${context.filePath ?? ""}|\${source}\`,
  );
  const knownSizes = sources.map((_source, index) => markdownImageSizes.get(sizeKeys[index]!));
`,
      },
      {
        target: `        return decodeMarkdownImage(uri, Image.getSize);`,
        replacement: `        const sizeKey = sizeKeys[index]!;
        return decodeMarkdownImage(uri, (target, success, failure) =>
          Image.getSize(
            target,
            (width, height) => {
              rememberMarkdownImageSize(sizeKey, width, height);
              success(width, height);
            },
            failure,
          ),
        );`,
      },
      {
        target: `      decoded: decoded[index].data === true,`,
        replacement: `      decoded:
        decoded[index].data === true ||
        (knownSizes[index] !== undefined && displayUrls[index] !== undefined),`,
      },
      {
        target: `  return {\n    markdown: prepared.render(resolved, unavailableImages, pendingImages),`,
        replacement: `  const sizedUrls = new Map(resolved);
  const reservedImages = new Set<string>();
  sources.forEach((source, index) => {
    const size = knownSizes[index];
    if (!size) return;
    const url = resolved.get(source);
    if (statuses[index] === "ready" && url) {
      sizedUrls.set(source, withMarkdownImageSize(url, size));
    } else if (statuses[index] === "pending") {
      sizedUrls.set(source, withMarkdownImageSize(MARKDOWN_IMAGE_RESERVED, size));
      reservedImages.add(source);
    }
  });
  const sizedPendingImages = new Set(
    [...pendingImages].filter((source) => !reservedImages.has(source)),
  );
  return {
    markdown: prepared.render(sizedUrls, unavailableImages, sizedPendingImages),`,
      },
    ],
    source: [
      {
        target: `        if (pending && !unavailable) url = PENDING_MARKDOWN_IMAGE;`,
        replacement: `        // ${marker}: a 16:9 pending box instead of the 640x640 placeholder's 320pt square.
        if (pending && !unavailable) url = \`\${PENDING_MARKDOWN_IMAGE}#paseo-size=1600x900\`;`,
      },
    ],
    renderer: [
      {
        target: `import { useMarkdownSource, type MarkdownImageContext } from "./images";`,
        replacement: `import {
  readPressedMarkdownImageUrl,
  useMarkdownSource,
  type MarkdownImageContext,
} from "./images";`,
      },
      {
        target: `    if (url !== PENDING_MARKDOWN_IMAGE) setImage({ type: "uri", uri: url });`,
        replacement: `    // ${marker}: strip the size fragment; ignore placeholders.
    const target = readPressedMarkdownImageUrl(url);
    if (target && target !== PENDING_MARKDOWN_IMAGE) setImage({ type: "uri", uri: target });`,
      },
    ],
    native: [
      {
        target: `@property (nonatomic, assign) CGFloat cachedAspectRatio;\n`,
        replacement: `@property (nonatomic, assign) CGFloat cachedAspectRatio;
@property (nonatomic, assign) CGSize paseoKnownImageSize;
`,
      },
      {
        target: `    _imageURL = imageURL;\n`,
        replacement: `    // ${marker}: "#paseo-size=WxH" appended by the app; strip it before loading.
    NSRange paseoSizeRange = [imageURL rangeOfString:@"#paseo-size=" options:NSBackwardsSearch];
    if (paseoSizeRange.location != NSNotFound) {
      NSArray<NSString *> *parts =
          [[imageURL substringFromIndex:NSMaxRange(paseoSizeRange)] componentsSeparatedByString:@"x"];
      if (parts.count == 2 && parts[0].doubleValue > 0 && parts[1].doubleValue > 0) {
        _paseoKnownImageSize = CGSizeMake(parts[0].doubleValue, parts[1].doubleValue);
      }
      imageURL = [imageURL substringToIndex:paseoSizeRange.location];
    }
    _imageURL = imageURL;
`,
      },
      {
        target: `  if (self.cachedMaxHeight > 0) {\n    RCTUIImage *source = self.originalImage;\n`,
        replacement: `  if (self.cachedMaxHeight > 0) {
    // ${marker}: final height from the first layout; never upscale small images.
    CGSize known = self.paseoKnownImageSize;
    if (known.width > 0 && known.height > 0 && width > 0) {
      return MAX(1.0, MIN(MIN(self.cachedMaxHeight, known.height), width * known.height / known.width));
    }
    RCTUIImage *source = self.originalImage;
`,
      },
    ],
  };

  const states = {};
  for (const [key, list] of Object.entries(edits)) {
    const src = srcs[key];
    if (src === null) states[key] = "missing";
    else if (src.includes(marker)) states[key] = "done";
    else if (list.every(({ target }) => src.split(target).length - 1 === 1)) states[key] = "todo";
    else states[key] = "unknown";
  }
  const summary = Object.entries(states)
    .map(([key, state]) => `${key} ${state}`)
    .join(", ");
  const values = Object.values(states);
  if (!values.every((state) => state === "todo" || state === "done")) {
    if (values.includes("done")) throw new Error(`[ui-patch] ${label}: half applied (${summary})`);
    console.warn(`[ui-patch] SKIPPED ${label}: ${summary}`);
    return;
  }
  for (const [key, list] of Object.entries(edits)) {
    if (states[key] !== "todo") continue;
    let src = srcs[key];
    for (const { target, replacement } of list) src = src.replace(target, () => replacement);
    fs.writeFileSync(files[key], src, "utf8");
  }
  console.log(`[ui-patch] Applied ${label} (${summary})`);
}

function verifyNoStaleExpo56Plus() {
  if (!fs.existsSync(path.join(repoDir, ".paseo-hybrid-expo54"))) return;
  const stale = [];
  for (const nmRoot of [path.join(repoDir, "node_modules"), path.join(appDir, "node_modules")]) {
    if (!fs.existsSync(nmRoot)) continue;
    for (const ent of fs.readdirSync(nmRoot, { withFileTypes: true })) {
      if (!ent.isDirectory() || !ent.name.startsWith("expo")) continue;
      const pj = path.join(nmRoot, ent.name, "package.json");
      if (!fs.existsSync(pj)) continue;
      const { version } = JSON.parse(fs.readFileSync(pj, "utf8"));
      if (/^5[6-9]\./.test(version || "")) {
        stale.push(`${path.relative(repoDir, pj)}=${version}`);
      }
    }
  }
  if (stale.length > 0) {
    throw new Error(`[hybrid] Found stale Expo 56/57+ packages after npm install:\n  ${stale.join("\n  ")}`);
  }
  console.log("[hybrid] Verified zero stale Expo 56/57+ packages in node_modules!");
}

// Resolve an installed package's package.json the way Node/Metro does (walk up node_modules dirs).
function resolveInstalledPkg(fromDir, name) {
  let dir = fromDir;
  while (true) {
    const pj = path.join(dir, "node_modules", ...name.split("/"), "package.json");
    if (fs.existsSync(pj)) return { pkgJsonPath: pj, pkg: JSON.parse(fs.readFileSync(pj, "utf8")) };
    if (path.resolve(dir) === path.resolve(repoDir)) return null;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

// npm install runs with --legacy-peer-deps, which silently accepts peer conflicts. Fail fast here
// (instead of shipping an IPA that dies with "undefined is not a function" at boot) when the
// Expo 54 runtime stack is not exactly the v0.12.0-proven set or React Navigation peers mismatch.
function verifyHybridRuntimeDeps() {
  if (!fs.existsSync(path.join(repoDir, ".paseo-hybrid-expo54"))) return;
  const expected = {
    react: EXPO54_APP_DEPS.react,
    "react-native": EXPO54_APP_DEPS["react-native"],
    expo: EXPO54_APP_DEPS.expo,
    "expo-router": EXPO54_APP_DEPS["expo-router"],
    "react-native-screens": EXPO54_APP_DEPS["react-native-screens"],
    ...EXPO54_REACT_NAVIGATION_PINS,
  };
  const problems = [];
  const resolved = {};
  for (const [name, want] of Object.entries(expected)) {
    const hit = resolveInstalledPkg(appDir, name);
    const got = hit?.pkg.version ?? "(missing)";
    resolved[name] = got;
    if (got !== want) problems.push(`${name}: expected ${want}, resolved ${got} from packages/app`);
  }

  let semver = null;
  try {
    semver = createRequire(path.join(repoDir, "package.json"))("semver");
  } catch {
    console.warn("[hybrid] semver not resolvable; skipping React Navigation peer range check");
  }
  if (semver) {
    for (const name of Object.keys(EXPO54_REACT_NAVIGATION_PINS)) {
      const hit = resolveInstalledPkg(appDir, name);
      if (!hit) continue;
      const pkgDir = path.dirname(hit.pkgJsonPath);
      for (const [peer, range] of Object.entries(hit.pkg.peerDependencies || {})) {
        if (!peer.startsWith("@react-navigation/")) continue;
        const peerHit = resolveInstalledPkg(pkgDir, peer);
        if (!peerHit) {
          problems.push(`${name}@${hit.pkg.version} peer ${peer}@${range} is not installed`);
        } else if (!semver.satisfies(peerHit.pkg.version, range, { includePrerelease: true })) {
          problems.push(`${name}@${hit.pkg.version} needs peer ${peer}@${range} but got ${peerHit.pkg.version}`);
        }
      }
    }
  }

  // Every bundled origin must resolve the SAME physical react / react-dom / react-native copy
  // (react-native's renderer, expo-router, React Navigation, the app and the workspace packages it links).
  const origins = [
    appDir,
    path.join(repoDir, "node_modules", "react-native"),
    path.join(repoDir, "node_modules", "expo-router"),
    path.join(repoDir, "node_modules", "@react-navigation", "native"),
  ];
  const appPkgJson = JSON.parse(fs.readFileSync(path.join(appDir, "package.json"), "utf8"));
  for (const dep of Object.keys({ ...appPkgJson.dependencies, ...appPkgJson.devDependencies })) {
    const hit = resolveInstalledPkg(appDir, dep);
    if (!hit) continue;
    const real = fs.realpathSync(path.dirname(hit.pkgJsonPath));
    if (real.startsWith(path.join(fs.realpathSync(repoDir), "packages") + path.sep)) origins.push(real);
  }
  for (const name of ["react", "react-dom", "react-native"]) {
    const copies = new Map();
    for (const origin of origins) {
      if (!fs.existsSync(origin)) continue;
      const hit = resolveInstalledPkg(origin, name);
      if (!hit) continue;
      const real = fs.realpathSync(path.dirname(hit.pkgJsonPath));
      if (!copies.has(real)) copies.set(real, { version: hit.pkg.version, from: [] });
      copies.get(real).from.push(path.relative(repoDir, origin) || ".");
    }
    if (copies.size > 1) {
      const detail = [...copies].map(([p, c]) => `${path.relative(repoDir, p)}@${c.version} <- ${c.from.join(", ")}`);
      problems.push(`multiple ${name} copies would be bundled:\n    ${detail.join("\n    ")}`);
    }
  }

  if (problems.length > 0) {
    throw new Error(`[hybrid] Expo 54 runtime dependency verification failed:\n  ${problems.join("\n  ")}`);
  }
  console.log(
    "[hybrid] Verified Expo 54 runtime stack: " +
      Object.entries(resolved).map(([k, v]) => `${k}@${v}`).join(", ")
  );
}

// Post-build guard on the plain-text (pre-Hermes) Metro bundle: exactly one React core module whose
// version matches the installed react (= the version react-native-renderer hard-checks at init).
function verifyJsBundleSingleReact(bundlePath) {
  const hybrid = fs.existsSync(path.join(repoDir, ".paseo-hybrid-expo54"));
  if (!fs.existsSync(bundlePath)) {
    const msg = `[bundle] JS bundle not found: ${bundlePath}`;
    if (hybrid) throw new Error(msg);
    console.warn(msg);
    return;
  }
  const want = resolveInstalledPkg(appDir, "react")?.pkg.version;
  const lines = fs.readFileSync(bundlePath, "utf8").split("\n");
  const found = [];
  let licenseFile = null;
  for (const line of lines) {
    if (line.startsWith("__d(function")) licenseFile = null;
    const lic = line.match(/^\s*\*\s+(react(?:-dom)?(?:-[a-z-]+)?\.production\.js)\s*$/);
    if (lic) licenseFile = lic[1];
    const ver = line.match(/^\s*exports\.version = "([^"]+)";/);
    if (ver && licenseFile) found.push({ file: licenseFile, version: ver[1] });
  }
  const reactCores = found.filter((f) => f.file === "react.production.js");
  const summary = found.map((f) => `${f.file}@${f.version}`).join(", ") || "(none)";
  const problems = [];
  if (reactCores.length !== 1) problems.push(`expected exactly 1 react.production.js module, found ${reactCores.length}`);
  for (const f of found) {
    if (want && f.version !== want) problems.push(`${f.file}@${f.version} != installed react@${want}`);
  }
  if (problems.length > 0) {
    const msg = `[bundle] React copies in ${path.basename(bundlePath)}: ${summary}\n  ${problems.join("\n  ")}`;
    if (hybrid) throw new Error(msg);
    console.warn(msg);
    return;
  }
  console.log(`[bundle] Verified single React copy in JS bundle: ${summary}`);
}

function patchExpoImageNativeSafety() {
  if (!fs.existsSync(path.join(repoDir, ".paseo-hybrid-expo54"))) return;
  const expoImagePkg = resolveInstalledPkg(appDir, "expo-image");
  if (!expoImagePkg) {
    throw new Error("[hybrid] expo-image package not found from packages/app");
  }
  const expoImageIosDir = path.join(path.dirname(expoImagePkg.pkgJsonPath), "ios");

  patchStrictFile(
    path.join(expoImageIosDir, "ImageModule.swift"),
    "[paseo-ios15] disable CoreSVG coder",
    [
      [
        "    SDImageCodersManager.shared.addCoder(SDImageSVGCoder.shared)",
        "    // [paseo-ios15] disable CoreSVG coder (SDImageSVGCoder crashes on iOS 15 animated/complex SVGs)\n    // SDImageCodersManager.shared.addCoder(SDImageSVGCoder.shared)",
        "disable SDImageSVGCoder registration",
      ],
    ],
    "expo-image ImageModule.swift"
  );

  patchStrictFile(
    path.join(expoImageIosDir, "ImageUtils.swift"),
    "[paseo-ios15] guard against zero/non-finite dimensions",
    [
      [
        `func idealSize(contentPixelSize: CGSize, containerSize: CGSize, scale: Double = 1.0, contentFit: ContentFit) -> CGSize {
  switch contentFit {`,
        `func idealSize(contentPixelSize: CGSize, containerSize: CGSize, scale: Double = 1.0, contentFit: ContentFit) -> CGSize {
  // [paseo-ios15] guard against zero/non-finite dimensions to prevent NaN/CGContext crashes
  guard contentPixelSize.width > 0, contentPixelSize.height > 0,
        contentPixelSize.width.isFinite, contentPixelSize.height.isFinite,
        containerSize.width > 0, containerSize.height > 0,
        containerSize.width.isFinite, containerSize.height.isFinite else {
    return .zero
  }
  switch contentFit {`,
        "idealSize zero/non-finite guard",
      ],
    ],
    "expo-image ImageUtils.swift"
  );

  patchStrictFile(
    path.join(expoImageIosDir, "ImageView.swift"),
    "[paseo-ios15] never pass zero/non-finite size to UIGraphicsImageRenderer",
    [
      [
        `  private func processImage(_ image: UIImage?, idealSize: CGSize, scale: Double) -> UIImage? {
    guard let image = image, !bounds.isEmpty else {
      return nil
    }`,
        `  private func processImage(_ image: UIImage?, idealSize: CGSize, scale: Double) -> UIImage? {
    guard let image = image, !bounds.isEmpty else {
      return nil
    }
    // [paseo-ios15] never pass zero/non-finite size to UIGraphicsImageRenderer
    guard idealSize.width > 0, idealSize.height > 0,
          idealSize.width.isFinite, idealSize.height.isFinite else {
      return nil
    }`,
        "processImage idealSize guard",
      ],
    ],
    "expo-image ImageView.swift"
  );

  patchStrictFile(
    path.join(expoImageIosDir, "ImageLoader.swift"),
    "[paseo-ios15] single-shot continuation guard",
    [
      [
        `    return try await withCheckedThrowingContinuation { continuation in
      imageManager.loadImage(with: source.uri, context: context, progress: nil) { image, _, error, _, _, _ in
        if let image {
          continuation.resume(returning: image)
        } else {
          continuation.resume(throwing: ImageLoadingFailed().causedBy(error))
        }
      }
    }`,
        `    return try await withCheckedThrowingContinuation { continuation in
      // [paseo-ios15] single-shot continuation guard
      let lock = NSLock()
      var resumed = false
      imageManager.loadImage(with: source.uri, context: context, progress: nil) { image, _, error, _, finished, _ in
        if !finished && image == nil && error == nil {
          return
        }
        lock.lock()
        let shouldResume = !resumed
        if shouldResume {
          resumed = true
        }
        lock.unlock()
        guard shouldResume else {
          return
        }
        if let image {
          continuation.resume(returning: image)
        } else {
          continuation.resume(throwing: ImageLoadingFailed().causedBy(error))
        }
      }
    }`,
        "single-shot continuation guard",
      ],
    ],
    "expo-image ImageLoader.swift"
  );
}

// Copy the pre-generated white-background / light-blue-line app icons into the Expo app so the
// iOS AppIcon and splash screen match the v0.19.1 R10 look. Asset files are validated up front —
// a missing PNG is a hard failure, never a silent skip.
function patchCustomAppIcons() {
  const iconSrc = path.join(HYBRID_PATCHES_DIR, "icon-light-blue.png");
  const splashSrc = path.join(HYBRID_PATCHES_DIR, "splash-icon-light-blue.png");
  for (const asset of [iconSrc, splashSrc]) {
    if (!fs.existsSync(asset)) {
      throw new Error(`[hybrid] Custom app icon asset missing: ${asset}`);
    }
  }
  const iconDest = path.join(appDir, "assets", "images", "icon.png");
  const splashDest = path.join(appDir, "assets", "images", "splash-icon.png");
  const identical = (src, dest) => {
    if (!fs.existsSync(dest)) return false;
    const a = fs.readFileSync(src);
    const b = fs.readFileSync(dest);
    return a.length === b.length && a.equals(b);
  };
  const iconSame = identical(iconSrc, iconDest);
  const splashSame = identical(splashSrc, splashDest);
  if (iconSame && splashSame) {
    console.log(`[hybrid] Already applied custom app icons -> ${path.relative(repoDir, iconDest)} / ${path.relative(repoDir, splashDest)}`);
    return;
  }
  fs.mkdirSync(path.dirname(iconDest), { recursive: true });
  fs.mkdirSync(path.dirname(splashDest), { recursive: true });
  if (!iconSame) fs.copyFileSync(iconSrc, iconDest);
  if (!splashSame) fs.copyFileSync(splashSrc, splashDest);
  console.log(`[hybrid] Applied custom app icons -> ${path.relative(repoDir, iconDest)} / ${path.relative(repoDir, splashDest)}`);
}

// iOS paste fixes: (1) native PasteInputModule.mm recycles swizzled text views and gates paste
// interception on a live registered view; (2) the JS wrapper re-registers on mount/focus so a
// Fabric-recycled UITextView is never tracked under a stale nativeID; (3) composer/touch input
// blurring + paste guards respect the active RetainedPanel.
function patchPasteInputIOS() {
  if (!fs.existsSync(path.join(repoDir, ".paseo-hybrid-expo54"))) return;
  const hit = resolveInstalledPkg(appDir, "@mattermost/react-native-paste-input");
  if (!hit) {
    throw new Error("[hybrid] @mattermost/react-native-paste-input not found from packages/app");
  }
  const pastePkgDir = path.dirname(hit.pkgJsonPath);

  patchStrictFile(
    path.join(pastePkgDir, "ios", "PasteInputModule.mm"),
    "[paseo-ios15] paste input recycling and visibility hardening",
    [
      [
        "#import <objc/message.h>\n",
        "#import <objc/message.h>\n\n// [paseo-ios15] paste input recycling and visibility hardening\n",
        "patch marker",
      ],
      [
        `    UIView *view = [self findBackingTextViewForTag:viewRef];
    if (view) {
        // Store the view using nativeID as key
        self.registeredViews[nativeID] = view;

        // Apply dynamic subclassing for paste interception
        [self applyDynamicSubclassing:view config:configDict nativeID:nativeID];
    } else if (retryCount < 10) {`,
        `    UIView *view = [self findBackingTextViewForTag:viewRef];
    if (view) {
        // [paseo-ios15] a recycled text view may still be registered under this nativeID.
        UIView *previousView = self.registeredViews[nativeID];
        if (previousView && previousView != view &&
            [objc_getAssociatedObject(previousView, kPasteInputNativeIDKey) isEqualToString:nativeID]) {
            [self removeDynamicSubclassing:previousView];
        }
        // Store the view using nativeID as key
        self.registeredViews[nativeID] = view;

        // Apply dynamic subclassing for paste interception
        [self applyDynamicSubclassing:view config:configDict nativeID:nativeID];
    } else if (retryCount < 20) {`,
        "findAndRegisterViewWithTag stale view cleanup + retry 20",
      ],
      [
        `        UIView *view = self.registeredViews[nativeID];
        if (view) {
            [self removeDynamicSubclassing:view];
            [self.registeredViews removeObjectForKey:nativeID];
        }`,
        `        UIView *view = self.registeredViews[nativeID];
        if (view) {
            // [paseo-ios15] drop the registration first, then clear swizzling only while the
            // view still belongs to nativeID; a recycled view must keep unrelated swizzles.
            [self.registeredViews removeObjectForKey:nativeID];
            NSString *currentNativeID = objc_getAssociatedObject(view, kPasteInputNativeIDKey);
            if (currentNativeID == nil || [currentNativeID isEqualToString:nativeID]) {
                [self removeDynamicSubclassing:view];
            }
        }`,
        "unregisterTextInput guarded swizzle removal",
      ],
      [
        `    // Check if already subclassed
    if (objc_getAssociatedObject(view, kOriginalClassKey)) {
        // Already subclassed, just update config
        objc_setAssociatedObject(view, kPasteInputConfigKey, config, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        [self applySmartPunctuationSettings:view config:config];
        return;
    }`,
        `    // Check if already subclassed
    if (objc_getAssociatedObject(view, kOriginalClassKey)) {
        // [paseo-ios15] the view may have been recycled from a different PasteInput. Drop stale
        // registrations pointing at it. Collect keys first — never mutate a dict while iterating.
        NSString *previousNativeID = objc_getAssociatedObject(view, kPasteInputNativeIDKey);
        if (previousNativeID && ![previousNativeID isEqualToString:nativeID]) {
            NSMutableArray<NSString *> *staleIDs = [NSMutableArray array];
            for (NSString *key in self.registeredViews) {
                if (![key isEqualToString:nativeID] && self.registeredViews[key] == view) {
                    [staleIDs addObject:key];
                }
            }
            for (NSString *key in staleIDs) [self.registeredViews removeObjectForKey:key];
        }
        objc_setAssociatedObject(view, kPasteInputConfigKey, config, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        objc_setAssociatedObject(view, kPasteInputModuleKey, self, OBJC_ASSOCIATION_ASSIGN);
        objc_setAssociatedObject(view, kPasteInputNativeIDKey, nativeID, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        [self applySmartPunctuationSettings:view config:config];
        return;
    }`,
        "applyDynamicSubclassing stale registration cleanup",
      ],
      [
        `static void pasteInputInterceptedPasteIMP(id self, SEL _cmd, id sender)
{
    // Get the module and config
    PasteInputModule *module = objc_getAssociatedObject(self, kPasteInputModuleKey);
    NSString *nativeID = objc_getAssociatedObject(self, kPasteInputNativeIDKey);
    Class originalClass = objc_getAssociatedObject(self, kOriginalClassKey);

    if (!module || !nativeID) {`,
        `static void pasteInputInterceptedPasteIMP(id self, SEL _cmd, id sender)
{
    // [paseo-ios15] never intercept paste from a hidden or off-window (recycled) view.
    UIView *textViewSelf = (UIView *)self;
    if (textViewSelf.window == nil) {
        return;
    }
    for (UIView *v = textViewSelf; v != nil; v = v.superview) {
        if (v.hidden || v.alpha < 0.01) {
            return;
        }
    }

    // Get the module and config
    PasteInputModule *module = objc_getAssociatedObject(self, kPasteInputModuleKey);
    NSString *nativeID = objc_getAssociatedObject(self, kPasteInputNativeIDKey);
    Class originalClass = objc_getAssociatedObject(self, kOriginalClassKey);

    if (!module || !nativeID) {`,
        "paste IMP hidden/off-window guard",
      ],
      [
        `    // Try to extract files from the pasteboard. If nothing extractable, fall
    // back to the system paste handler — that's our signal that the pasteboard
    // only contained text/rich-text representations.
    UIPasteboard *pasteboard = [UIPasteboard generalPasteboard];`,
        `    // [paseo-ios15] resolve the live nativeID from the current superview tag: a Fabric-recycled
    // UITextView may still carry the associated ID of a different composer.
    NSInteger liveSuperTag = textViewSelf.superview ? textViewSelf.superview.tag : 0;
    NSString *resolvedNativeID = liveSuperTag > 0
        ? [NSString stringWithFormat:@"PasteInput_%ld", (long)liveSuperTag]
        : nativeID;
    if (!module || !resolvedNativeID || module.registeredViews[resolvedNativeID] != self) {
        // Not a live PasteInput view: hand the paste back to the system paste: selector.
        if (originalClass) {
            struct objc_super superData = {
                .receiver = self,
                .super_class = originalClass
            };
            ((void(*)(struct objc_super *, SEL, id))objc_msgSendSuper)(&superData, _cmd, sender);
        }
        return;
    }
    if (![resolvedNativeID isEqualToString:nativeID]) {
        objc_setAssociatedObject(self, kPasteInputNativeIDKey, resolvedNativeID, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }

    // Try to extract files from the pasteboard. If nothing extractable, fall
    // back to the system paste handler — that's our signal that the pasteboard
    // only contained text/rich-text representations.
    UIPasteboard *pasteboard = [UIPasteboard generalPasteboard];`,
        "paste IMP live nativeID + ownership check",
      ],
      [
        `    NSMutableDictionary *payload = [@{
        @"nativeID": nativeID,
        @"data": files,
    } mutableCopy];`,
        `    NSMutableDictionary *payload = [@{
        @"nativeID": resolvedNativeID,
        @"data": files,
    } mutableCopy];`,
        "paste event payload uses resolvedNativeID",
      ],
      [
        `    // Special handling for paste: enable it if there's any content in pasteboard
    if (action == @selector(paste:)) {
        UIPasteboard *pasteboard = [UIPasteboard generalPasteboard];

        // Check if pasteboard has any items (images, files, text, etc.)
        BOOL hasContent = pasteboard.hasImages || pasteboard.hasURLs || pasteboard.hasStrings || pasteboard.numberOfItems > 0;

        if (hasContent) {
            return YES;
        }
    }`,
        `    // Special handling for paste: enable it if there's any content in pasteboard
    if (action == @selector(paste:)) {
        // [paseo-ios15] only a live registered PasteInput view may short-circuit the clipboard
        // check; a plain TextInput reusing this view falls through to objc_msgSendSuper below.
        PasteInputModule *module = objc_getAssociatedObject(self, kPasteInputModuleKey);
        NSString *nativeID = objc_getAssociatedObject(self, kPasteInputNativeIDKey);
        NSInteger liveSuperTag = ((UIView *)self).superview ? ((UIView *)self).superview.tag : 0;
        NSString *resolvedNativeID = liveSuperTag > 0
            ? [NSString stringWithFormat:@"PasteInput_%ld", (long)liveSuperTag]
            : nativeID;
        if (module && resolvedNativeID && module.registeredViews[resolvedNativeID] == self) {
            if ([self isKindOfClass:[UITextView class]] && !((UITextView *)self).editable) {
                return NO;
            }
            UIPasteboard *pasteboard = [UIPasteboard generalPasteboard];
            BOOL hasContent = pasteboard.hasImages || pasteboard.hasURLs || pasteboard.hasStrings || pasteboard.numberOfItems > 0;
            if (hasContent) {
                return YES;
            }
        }
    }`,
        "canPerformAction paste guard",
      ],
    ],
    "PasteInputModule.mm paste recycling/visibility hardening"
  );

  const PASTE_MARKER = "[paseo-ios15] paste input focus re-register";
  patchStrictFile(
    path.join(pastePkgDir, "src", "PasteInput.tsx"),
    PASTE_MARKER,
    [
      [
        "import { Platform, TextInput, NativeEventEmitter } from 'react-native';",
        "import { Platform, TextInput, NativeEventEmitter, type TextInputProps } from 'react-native';",
        "TextInputProps type import",
      ],
      [
        `    // Register/unregister with native module on mount/unmount
    useEffect(() => {
        // Get the native tag from the ref's internal __nativeTag property
        // @ts-ignore - __nativeTag is an internal property
        const nativeTag = textInputRef.current?.__nativeTag;

        if (!nativeTag) {
            if (__DEV__) {
                console.warn('[PasteInput] Could not get native tag from ref');
            }
            return;
        }

        // Use the actual React native tag as the identifier
        const nativeID = \`PasteInput_\${nativeTag}\`;
        nativeIDRef.current = nativeID;

        // Register this TextInput instance by passing the nativeID
        NativePasteInputModule.registerTextInput(nativeID, {
            disableCopyPaste,
            smartPunctuation,
        });

        // Listen for paste events
        const subscription = PasteInputEventEmitter!.addListener(
            'onPaste',
            (event: {
                nativeID: string;
                data: PastedFile[];
                error?: string;
            }) => {
                // Only handle events for this instance
                if (event.nativeID === nativeID) {
                    onPasteRef.current?.(event.error || null, event.data);
                }
            }
        );

        // Cleanup on unmount
        return () => {
            subscription.remove();
            NativePasteInputModule.unregisterTextInput(nativeID);
        };
    }, []); // Empty deps - only run on mount/unmount

    // Update config if props change
    useEffect(() => {
        if (nativeIDRef.current) {
            NativePasteInputModule.registerTextInput(nativeIDRef.current, {
                disableCopyPaste,
                smartPunctuation,
            });
        }
    }, [disableCopyPaste, smartPunctuation]);

    return <TextInput ref={textInputRef} {...textInputProps} />;`,
        `    // [paseo-ios15] paste input focus re-register
    const configRef = useRef({ disableCopyPaste, smartPunctuation });
    configRef.current = { disableCopyPaste, smartPunctuation };
    const didMountConfigEffectRef = useRef(false);

    const registerCurrentInput = (): boolean => {
        const nativeTag = (textInputRef.current as unknown as { __nativeTag?: number } | null)?.__nativeTag;
        if (!nativeTag) return false;
        const nextID = \`PasteInput_\${nativeTag}\`;
        if (nativeIDRef.current && nativeIDRef.current !== nextID) {
            NativePasteInputModule.unregisterTextInput(nativeIDRef.current);
        }
        nativeIDRef.current = nextID;
        NativePasteInputModule.registerTextInput(nextID, configRef.current);
        return true;
    };

    // Register/unregister with native module on mount/unmount
    useEffect(() => {
        let cancelled = false;
        let rafId: number | null = null;
        const subscription = PasteInputEventEmitter!.addListener(
            'onPaste',
            (event: {
                nativeID: string;
                data: PastedFile[];
                error?: string;
            }) => {
                if (nativeIDRef.current && event.nativeID === nativeIDRef.current) {
                    onPasteRef.current?.(event.error || null, event.data);
                }
            }
        );

        if (!registerCurrentInput() && typeof requestAnimationFrame === 'function') {
            rafId = requestAnimationFrame(() => {
                if (!cancelled) registerCurrentInput();
            });
        }

        // Cleanup on unmount
        return () => {
            cancelled = true;
            if (rafId != null && typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(rafId);
            }
            subscription.remove();
            if (nativeIDRef.current) {
                NativePasteInputModule.unregisterTextInput(nativeIDRef.current);
                nativeIDRef.current = null;
            }
        };
    }, []); // Empty deps - only run on mount/unmount

    // Update config if props change
    useEffect(() => {
        if (!didMountConfigEffectRef.current) {
            didMountConfigEffectRef.current = true;
            return;
        }
        if (nativeIDRef.current) {
            NativePasteInputModule.registerTextInput(nativeIDRef.current, {
                disableCopyPaste,
                smartPunctuation,
            });
        }
    }, [disableCopyPaste, smartPunctuation]);

    // [paseo-ios15] re-register on focus; keep the composer's own onFocus handler
    const handleFocus: TextInputProps['onFocus'] = (e) => {
        registerCurrentInput();
        textInputProps.onFocus?.(e);
    };

    return <TextInput ref={textInputRef} {...textInputProps} onFocus={handleFocus} />;`,
        "PasteInput.tsx mount/focus re-registration",
      ],
    ],
    "src/PasteInput.tsx paste focus re-register"
  );

  patchStrictFile(
    path.join(pastePkgDir, "lib", "module", "PasteInput.js"),
    PASTE_MARKER,
    [
      [
        `  // Register/unregister with native module on mount/unmount
  useEffect(() => {
    // Get the native tag from the ref's internal __nativeTag property
    // @ts-ignore - __nativeTag is an internal property
    const nativeTag = textInputRef.current?.__nativeTag;
    if (!nativeTag) {
      if (__DEV__) {
        console.warn('[PasteInput] Could not get native tag from ref');
      }
      return;
    }

    // Use the actual React native tag as the identifier
    const nativeID = \`PasteInput_\${nativeTag}\`;
    nativeIDRef.current = nativeID;

    // Register this TextInput instance by passing the nativeID
    NativePasteInputModule.registerTextInput(nativeID, {
      disableCopyPaste,
      smartPunctuation
    });

    // Listen for paste events
    const subscription = PasteInputEventEmitter.addListener('onPaste', event => {
      // Only handle events for this instance
      if (event.nativeID === nativeID) {
        onPasteRef.current?.(event.error || null, event.data);
      }
    });

    // Cleanup on unmount
    return () => {
      subscription.remove();
      NativePasteInputModule.unregisterTextInput(nativeID);
    };
  }, []); // Empty deps - only run on mount/unmount

  // Update config if props change
  useEffect(() => {
    if (nativeIDRef.current) {
      NativePasteInputModule.registerTextInput(nativeIDRef.current, {
        disableCopyPaste,
        smartPunctuation
      });
    }
  }, [disableCopyPaste, smartPunctuation]);
  return /*#__PURE__*/_jsx(TextInput, {
    ref: textInputRef,
    ...textInputProps
  });`,
        `  // [paseo-ios15] paste input focus re-register
  const configRef = useRef({ disableCopyPaste, smartPunctuation });
  configRef.current = { disableCopyPaste, smartPunctuation };
  const didMountConfigEffectRef = useRef(false);
  const registerCurrentInput = () => {
    const nativeTag = textInputRef.current?.__nativeTag;
    if (!nativeTag) return false;
    const nextID = \`PasteInput_\${nativeTag}\`;
    if (nativeIDRef.current && nativeIDRef.current !== nextID) {
      NativePasteInputModule.unregisterTextInput(nativeIDRef.current);
    }
    nativeIDRef.current = nextID;
    NativePasteInputModule.registerTextInput(nextID, configRef.current);
    return true;
  };

  // Register/unregister with native module on mount/unmount
  useEffect(() => {
    let cancelled = false;
    let rafId = null;
    const subscription = PasteInputEventEmitter.addListener('onPaste', event => {
      if (nativeIDRef.current && event.nativeID === nativeIDRef.current) {
        onPasteRef.current?.(event.error || null, event.data);
      }
    });

    if (!registerCurrentInput() && typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(() => {
        if (!cancelled) registerCurrentInput();
      });
    }

    // Cleanup on unmount
    return () => {
      cancelled = true;
      if (rafId != null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
      subscription.remove();
      if (nativeIDRef.current) {
        NativePasteInputModule.unregisterTextInput(nativeIDRef.current);
        nativeIDRef.current = null;
      }
    };
  }, []); // Empty deps - only run on mount/unmount

  // Update config if props change
  useEffect(() => {
    if (!didMountConfigEffectRef.current) {
      didMountConfigEffectRef.current = true;
      return;
    }
    if (nativeIDRef.current) {
      NativePasteInputModule.registerTextInput(nativeIDRef.current, {
        disableCopyPaste,
        smartPunctuation
      });
    }
  }, [disableCopyPaste, smartPunctuation]);

  // [paseo-ios15] re-register on focus; keep the composer's own onFocus handler.
  const handleFocus = e => {
    registerCurrentInput();
    textInputProps.onFocus?.(e);
  };
  return /*#__PURE__*/_jsx(TextInput, {
    ref: textInputRef,
    ...textInputProps,
    onFocus: handleFocus
  });`,
        "lib/module/PasteInput.js mount/focus re-registration",
      ],
    ],
    "lib/module/PasteInput.js paste focus re-register"
  );

  patchStrictFile(
    path.join(pastePkgDir, "lib", "commonjs", "PasteInput.js"),
    PASTE_MARKER,
    [
      [
        `  // Register/unregister with native module on mount/unmount
  (0, _react.useEffect)(() => {
    // Get the native tag from the ref's internal __nativeTag property
    // @ts-ignore - __nativeTag is an internal property
    const nativeTag = textInputRef.current?.__nativeTag;
    if (!nativeTag) {
      if (__DEV__) {
        console.warn('[PasteInput] Could not get native tag from ref');
      }
      return;
    }

    // Use the actual React native tag as the identifier
    const nativeID = \`PasteInput_\${nativeTag}\`;
    nativeIDRef.current = nativeID;

    // Register this TextInput instance by passing the nativeID
    _NativePasteInputModule.default.registerTextInput(nativeID, {
      disableCopyPaste,
      smartPunctuation
    });

    // Listen for paste events
    const subscription = PasteInputEventEmitter.addListener('onPaste', event => {
      // Only handle events for this instance
      if (event.nativeID === nativeID) {
        onPasteRef.current?.(event.error || null, event.data);
      }
    });

    // Cleanup on unmount
    return () => {
      subscription.remove();
      _NativePasteInputModule.default.unregisterTextInput(nativeID);
    };
  }, []); // Empty deps - only run on mount/unmount

  // Update config if props change
  (0, _react.useEffect)(() => {
    if (nativeIDRef.current) {
      _NativePasteInputModule.default.registerTextInput(nativeIDRef.current, {
        disableCopyPaste,
        smartPunctuation
      });
    }
  }, [disableCopyPaste, smartPunctuation]);
  return /*#__PURE__*/(0, _jsxRuntime.jsx)(_reactNative.TextInput, {
    ref: textInputRef,
    ...textInputProps
  });`,
        `  // [paseo-ios15] paste input focus re-register
  const configRef = (0, _react.useRef)({ disableCopyPaste, smartPunctuation });
  configRef.current = { disableCopyPaste, smartPunctuation };
  const didMountConfigEffectRef = (0, _react.useRef)(false);
  const registerCurrentInput = () => {
    const nativeTag = textInputRef.current?.__nativeTag;
    if (!nativeTag) return false;
    const nextID = \`PasteInput_\${nativeTag}\`;
    if (nativeIDRef.current && nativeIDRef.current !== nextID) {
      _NativePasteInputModule.default.unregisterTextInput(nativeIDRef.current);
    }
    nativeIDRef.current = nextID;
    _NativePasteInputModule.default.registerTextInput(nextID, configRef.current);
    return true;
  };

  // Register/unregister with native module on mount/unmount
  (0, _react.useEffect)(() => {
    let cancelled = false;
    let rafId = null;
    const subscription = PasteInputEventEmitter.addListener('onPaste', event => {
      if (nativeIDRef.current && event.nativeID === nativeIDRef.current) {
        onPasteRef.current?.(event.error || null, event.data);
      }
    });

    if (!registerCurrentInput() && typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(() => {
        if (!cancelled) registerCurrentInput();
      });
    }

    // Cleanup on unmount
    return () => {
      cancelled = true;
      if (rafId != null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
      subscription.remove();
      if (nativeIDRef.current) {
        _NativePasteInputModule.default.unregisterTextInput(nativeIDRef.current);
        nativeIDRef.current = null;
      }
    };
  }, []); // Empty deps - only run on mount/unmount

  // Update config if props change
  (0, _react.useEffect)(() => {
    if (!didMountConfigEffectRef.current) {
      didMountConfigEffectRef.current = true;
      return;
    }
    if (nativeIDRef.current) {
      _NativePasteInputModule.default.registerTextInput(nativeIDRef.current, {
        disableCopyPaste,
        smartPunctuation
      });
    }
  }, [disableCopyPaste, smartPunctuation]);

  // [paseo-ios15] re-register on focus; keep the composer's own onFocus handler.
  const handleFocus = e => {
    registerCurrentInput();
    textInputProps.onFocus?.(e);
  };
  return /*#__PURE__*/(0, _jsxRuntime.jsx)(_reactNative.TextInput, {
    ref: textInputRef,
    ...textInputProps,
    onFocus: handleFocus
  });`,
        "lib/commonjs/PasteInput.js mount/focus re-registration",
      ],
    ],
    "lib/commonjs/PasteInput.js paste focus re-register"
  );

  patchStrictFile(
    path.join(appDir, "src", "composer", "input", "input.tsx"),
    "[paseo-ios15] blur inactive touch composer",
    [
      [
        `      if (!isPaneFocused && isWeb && !finePointer) {
        // Hiding a retained tab only blurs its editor after the browser renders.
        // A quick return before that frame would otherwise keep touch focus.
        textInputRef.current?.blur();
      }`,
        `      // [paseo-ios15] blur inactive touch composer
      if (!isPaneFocused && !finePointer) {
        textInputRef.current?.blur();
      }`,
        "blur inactive touch composer on native too",
      ],
    ],
    "composer/input/input.tsx blur inactive touch composer"
  );

  patchStrictFile(
    path.join(appDir, "src", "components", "ui", "text-input", "text-input.native.tsx"),
    "[paseo-ios15] guard paste and focus by RetainedPanel active state",
    [
      [
        `import React, {
  forwardRef,`,
        `import React, {
  forwardRef,
  useEffect,`,
        "useEffect import",
      ],
      [
        'import { useIsInsideBottomSheet } from "@/components/ui/bottom-sheet-scope";',
        'import { useIsInsideBottomSheet } from "@/components/ui/bottom-sheet-scope";\nimport { useRetainedPanelActive } from "@/components/retained-panel";',
        "useRetainedPanelActive import",
      ],
      [
        `    const setReplacementFocus = useCallback((autoFocus: boolean) => {
      setReplacement((current) => ({ ...current, autoFocus }));
    }, []);

    useImperativeHandle(`,
        `    const setReplacementFocus = useCallback((autoFocus: boolean) => {
      setReplacement((current) => ({ ...current, autoFocus }));
    }, []);

    // [paseo-ios15] guard paste and focus by RetainedPanel active state
    const isRetainedPanelActive = useRetainedPanelActive();
    const isRetainedPanelActiveRef = useRef(isRetainedPanelActive);
    isRetainedPanelActiveRef.current = isRetainedPanelActive;
    useEffect(() => {
      if (!isRetainedPanelActive) {
        if (isAwaitingReplacementRef.current) {
          setReplacementFocus(false);
        } else {
          inputRef.current?.blur();
        }
      }
    }, [isRetainedPanelActive, setReplacementFocus]);

    useImperativeHandle(`,
        "RetainedPanel active guard in EditingTextInputNative",
      ],
      [
        `    const handlePaste = useCallback(
      (error: string | null | undefined, files: PastedFile[]) => {
        if (error) {`,
        `    const handlePaste = useCallback(
      (error: string | null | undefined, files: PastedFile[]) => {
        // [paseo-ios15] ignore paste events from inactive retained panels
        if (!isRetainedPanelActiveRef.current) return;
        if (error) {`,
        "handlePaste inactive-panel guard",
      ],
    ],
    "text-input.native.tsx RetainedPanel paste/focus guard"
  );
}

function patchCodeBlockCopyFeedback() {
  const filePath = path.join(
    repoDir,
    "packages",
    "react-native-enriched-markdown",
    "ios",
    "segments",
    "ENRMCodeBlockContainerView.m"
  );
  patchStrictFile(
    filePath,
    "[paseo-ios15] code block copy feedback",
    [
      [
        `#import "PasteboardUtils.h"
#if TARGET_OS_OSX
#import "ENRMMenuAction.h"
#endif`,
        `#import "PasteboardUtils.h"
#if !TARGET_OS_OSX
#import <QuartzCore/QuartzCore.h>
#endif
#if TARGET_OS_OSX
#import "ENRMMenuAction.h"
#endif`,
        "QuartzCore import (iOS only)",
      ],
      [
        `  CGContextStrokePath(context);
  CGPathRelease(path);
}

// Height geometry and code-run construction shared by the instance layout path`,
        `  CGContextStrokePath(context);
  CGPathRelease(path);
}

#if !TARGET_OS_OSX
// [paseo-ios15] code block copy feedback
// Lucide Check icon: same 24-unit grid / 2-unit round stroke as ENRMDrawCopyIcon, path M20 6 L9 17 L4 12.
static void ENRMDrawCheckIcon(CGContextRef context, CGFloat size)
{
  CGContextScaleCTM(context, size / 24.0, size / 24.0);
  CGContextSetLineWidth(context, 2);
  CGContextSetLineCap(context, kCGLineCapRound);
  CGContextSetLineJoin(context, kCGLineJoinRound);
  CGContextSetRGBStrokeColor(context, 0, 0, 0, 1);
  CGMutablePathRef path = CGPathCreateMutable();
  CGPathMoveToPoint(path, NULL, 20, 6);
  CGPathAddLineToPoint(path, NULL, 9, 17);
  CGPathAddLineToPoint(path, NULL, 4, 12);
  CGContextAddPath(context, path);
  CGContextStrokePath(context);
  CGPathRelease(path);
}

// Template UIImage for the header button: Copy by default, Check while showing copied feedback.
// Size is derived from the code font exactly as in +headerCopyButtonForConfig:target:action:.
static UIImage *ENRMHeaderIconTemplate(BOOL check, StyleConfig *config)
{
  CGFloat size = [config codeBlockFont].pointSize * kENRMHeaderIconScale;
  UIGraphicsImageRenderer *renderer = [[UIGraphicsImageRenderer alloc] initWithSize:CGSizeMake(size, size)];
  UIImage *image = [renderer imageWithActions:^(UIGraphicsImageRendererContext *context) {
    if (check) {
      ENRMDrawCheckIcon(context.CGContext, size);
    } else {
      ENRMDrawCopyIcon(context.CGContext, size);
    }
  }];
  return [image imageWithRenderingMode:UIImageRenderingModeAlwaysTemplate];
}
#endif

// Height geometry and code-run construction shared by the instance layout path`,
        "Check icon + template image helpers (iOS only)",
      ],
      [
        `#if !TARGET_OS_OSX
@interface ENRMCodeBlockContainerView () <UIContextMenuInteractionDelegate, UIGestureRecognizerDelegate>
@end
#endif`,
        `#if !TARGET_OS_OSX
@interface ENRMCodeBlockContainerView () <UIContextMenuInteractionDelegate, UIGestureRecognizerDelegate>
- (void)paseoShowCopiedFeedback;
- (void)paseoResetCopyFeedback;
@end
#endif`,
        "copy feedback method declarations (iOS only)",
      ],
      [
        `#if !TARGET_OS_OSX
  UIFont *_headerFont;
  UIButton *_copyButton;
  UITapGestureRecognizer *_tapRecognizer;
#else`,
        `#if !TARGET_OS_OSX
  UIFont *_headerFont;
  UIButton *_copyButton;
  UITapGestureRecognizer *_tapRecognizer;
  NSUInteger _copyFeedbackGeneration;
  BOOL _copyFeedbackShowing;
#else`,
        "copy feedback generation ivar (iOS only)",
      ],
      [
        `  _pending = pending;
  // Header stays visible while streaming; only copying is held back.
  _copyButton.enabled = !pending;`,
        `  _pending = pending;
  // Header stays visible while streaming; only copying is held back.
  _copyButton.enabled = !pending;
#if !TARGET_OS_OSX
  if (pending) {
    [self paseoResetCopyFeedback];
  }
#endif`,
        "setPending: reset copy feedback when streaming starts (iOS only)",
      ],
      [
        `- (void)applyCodeBlockNode:(MarkdownASTNode *)node
{
  _cachedCode = ENRMCodeBlockExtractCode(node);
  _fenceChar = ENRMCodeBlockFenceChar(node);`,
        `- (void)applyCodeBlockNode:(MarkdownASTNode *)node
{
  NSString *previousCode = _cachedCode;
  _cachedCode = ENRMCodeBlockExtractCode(node);
#if !TARGET_OS_OSX
  if (![_cachedCode isEqualToString:previousCode]) {
    [self paseoResetCopyFeedback];
  }
#endif
  _fenceChar = ENRMCodeBlockFenceChar(node);`,
        "applyCodeBlockNode: reset copy feedback when code changes (iOS only)",
      ],
      [
        `- (void)copyCodeToPasteboard
{
  copyStringToPasteboard(_cachedCode);
  if (self.onCopyPress) {
    self.onCopyPress(_cachedCode ?: @"", _cachedLanguage ?: @"");
  }
}`,
        `- (void)copyCodeToPasteboard
{
  if (_pending) {
    return;
  }
  copyStringToPasteboard(_cachedCode);
  if (self.onCopyPress) {
    self.onCopyPress(_cachedCode ?: @"", _cachedLanguage ?: @"");
  }
#if !TARGET_OS_OSX
  [self paseoShowCopiedFeedback];
#endif
}`,
        "copyCodeToPasteboard: pending guard + copied feedback (iOS only)",
      ],
      [
        `- (void)copyMarkdownToPasteboard
{
`,
        `#if !TARGET_OS_OSX
- (void)paseoShowCopiedFeedback
{
  NSUInteger generation = ++_copyFeedbackGeneration;
  _copyFeedbackShowing = YES;
  UIButton *button = _copyButton;
  UIImage *checkImage = ENRMHeaderIconTemplate(YES, _config);
  UIColor *feedbackColor = [UIColor colorWithRed:0x38 / 255.0
                                           green:0xBD / 255.0
                                            blue:0xF8 / 255.0
                                           alpha:1.0];
  [UIView transitionWithView:_copyButton
                    duration:0.2
                     options:UIViewAnimationOptionTransitionCrossDissolve |
                             UIViewAnimationOptionAllowUserInteraction
                  animations:^{
                    [button setImage:checkImage forState:UIControlStateNormal];
                    button.tintColor = feedbackColor;
                  }
                  completion:nil];

  // Scale pop on the layer only -- _copyButton.transform is never modified.
  CASpringAnimation *spring = [CASpringAnimation animationWithKeyPath:@"transform.scale"];
  spring.fromValue = @0.85;
  spring.toValue = @1.0;
  spring.damping = 10;
  spring.duration = spring.settlingDuration;
  [_copyButton.layer addAnimation:spring forKey:@"paseo.copy.feedback.spring"];

  UIImpactFeedbackGenerator *feedback =
      [[UIImpactFeedbackGenerator alloc] initWithStyle:UIImpactFeedbackStyleLight];
  [feedback impactOccurred];

  __weak ENRMCodeBlockContainerView *weakSelf = self;
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.5 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
    ENRMCodeBlockContainerView *strongSelf = weakSelf;
    if (!strongSelf || strongSelf->_copyFeedbackGeneration != generation) return;
    [strongSelf paseoResetCopyFeedback];
  });
}

- (void)paseoResetCopyFeedback
{
  _copyFeedbackGeneration++;
  if (!_copyFeedbackShowing) {
    return;
  }
  _copyFeedbackShowing = NO;
  [_copyButton.layer removeAnimationForKey:@"paseo.copy.feedback.spring"];
  [_copyButton setImage:ENRMHeaderIconTemplate(NO, _config) forState:UIControlStateNormal];
  _copyButton.tintColor = [[_config codeBlockColor] colorWithAlphaComponent:kENRMHeaderSecondaryAlpha];
}
#endif

- (void)copyMarkdownToPasteboard
{
`,
        "paseoShowCopiedFeedback / paseoResetCopyFeedback (iOS only)",
      ],
    ],
    "code block copy feedback"
  );
}

function patchSendButtonLightBlue() {
  const filePath = path.join(appDir, "src", "composer", "input", "input.tsx");
  patchStrictFile(
    filePath,
    "[paseo-ios15] send button light blue",
    [
      [
        `  sendButtonDisc: {
    width: TOOLBAR_DISC_SIZE,
    height: TOOLBAR_DISC_SIZE,
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.accent,`,
        `  // [paseo-ios15] send button light blue
  sendButtonDisc: {
    width: TOOLBAR_DISC_SIZE,
    height: TOOLBAR_DISC_SIZE,
    borderRadius: theme.borderRadius.full,
    backgroundColor: "#38BDF8",`,
        "sendButtonDisc background",
      ],
      [
        `  sendButtonDiscLabeled: {
    minWidth: TOOLBAR_DISC_SIZE,
    height: TOOLBAR_DISC_SIZE,
    paddingHorizontal: theme.spacing[3],
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.accent,`,
        `  sendButtonDiscLabeled: {
    minWidth: TOOLBAR_DISC_SIZE,
    height: TOOLBAR_DISC_SIZE,
    paddingHorizontal: theme.spacing[3],
    borderRadius: theme.borderRadius.full,
    backgroundColor: "#38BDF8",`,
        "sendButtonDiscLabeled background",
      ],
      [
        `  sendButtonLabel: {
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.accentForeground,`,
        `  sendButtonLabel: {
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.medium,
    color: "#FFFFFF",`,
        "sendButtonLabel color",
      ],
      [
        `const iconAccentForegroundMapping = (theme: Theme) => ({ color: theme.colors.accentForeground });`,
        `const iconAccentForegroundMapping = (theme: Theme) => ({ color: "#FFFFFF" });`,
        "iconAccentForegroundMapping (SendButtonContent only) color",
      ],
    ],
    "send button light blue"
  );
}

// R19: "晴空" — UI-only redesign on top of R18. R20 turned the visual redesign off; the two
// style-independent sub-patches (press feedback + 120Hz) moved into patchPressFeedbackAnd120Hz().
// Kept as a flag so the sky function stays a no-op without removing its strict patch code.
const ENABLE_SKY_REDESIGN = false;

function patchSkyRedesign() {
  if (!ENABLE_SKY_REDESIGN) {
    console.log("[sky] disabled");
    return;
  }
  const srcRoot = path.join(appDir, "src");

  // 1. Theme tokens + skyUserBubbleColor helper (src/styles/theme.ts).
  patchStrictFile(
    path.join(srcRoot, "styles", "theme.ts"),
    "[paseo-ios15] sky redesign",
    [
      [
        `const lightSemanticColors = buildLightSemanticColors({
  surface0: "#ffffff",
  surface1: "#fafafa",
  surface2: "#f4f4f5",
  surface3: "#e4e4e7",
  surface4: "#d4d4d8",
  surfaceSidebar: "#f4f4f5",
  foreground: "#1a1a1e",
  foregroundMuted: "#71717a",
  foregroundExtraMuted: "#a1a1aa",
  border: "#e4e4e7",
  borderAccent: "#ececf1",
  accent: "#20744A",
  accentBright: "#239956",
  accentForeground: "#ffffff",
  primary: "#18181b",
  primaryForeground: "#fafafa",
  destructive: "#b04138",
  terminalBlack: "#1a1a1e",
  terminalBrightBlack: "#3f3f46",
});`,
        `const lightSemanticColors = buildLightSemanticColors({
  surface0: "#FFFFFF",
  surface1: "#F8FAFC",
  surface2: "#F1F5F9",
  surface3: "#E2E8F0",
  surface4: "#CBD5E1",
  surfaceSidebar: "#F8FAFC",
  surfaceSidebarSelected: "#BAE6FD",
  foregroundSidebarSelected: "#0369A1",
  foreground: "#0F172A",
  foregroundMuted: "#64748B",
  foregroundExtraMuted: "#94A3B8",
  border: "#E2E8F0",
  borderAccent: "#DCE4EE",
  accent: "#0284C7",
  accentBright: "#0369A1",
  accentForeground: "#FFFFFF",
  primary: "#0F172A",
  primaryForeground: "#F8FAFC",
  destructive: "#b04138",
  terminalBlack: "#1a1a1e",
  terminalBrightBlack: "#3f3f46",
});`,
        "light semantic colors (sky)",
      ],
      [
        `const paseoDarkColors = buildDarkSemanticColors({
  surface0: "#181B1A",
  surface1: "#1E2120",
  surface2: "#272A29",
  surface3: "#434645",
  surface4: "#595B5B",
  surfaceSidebar: "#141716",
  foregroundMuted: "#A1A5A4",
  foregroundExtraMuted: "#717574",
  border: "#252B2A",
  borderAccent: "#2F3534",
  accent: "#20744A",
  accentBright: "#7ccba0",
  destructive: "#c64f43", // warm red, hue ~7 — reads as red (not pink) against the green tint
  terminalBlack: "#141716",
  terminalBrightBlack: "#434645",
});`,
        `const paseoDarkColors = buildDarkSemanticColors({
  surface0: "#0F1419",
  surface1: "#151B22",
  surface2: "#1C242D",
  surface3: "#2A3441",
  surface4: "#3A4655",
  surfaceSidebar: "#0B1015",
  surfaceSidebarSelected: "#12324A",
  foregroundSidebarSelected: "#7DD3FC",
  foregroundMuted: "#9AA7B6",
  foregroundExtraMuted: "#6B7787",
  border: "#1E2731",
  borderAccent: "#263140",
  accent: "#0284C7",
  accentBright: "#7DD3FC",
  destructive: "#c64f43", // warm red, hue ~7 — reads as red (not pink) against the green tint
  terminalBlack: "#0B1015",
  terminalBrightBlack: "#2A3441",
});`,
        "default dark semantic colors (sky)",
      ],
      [
        `export const BORDER_RADIUS = {
  none: 0,
  sm: 2,
  base: 4,
  md: 6,
  lg: 8,
  xl: 12,
  "2xl": 16,
  full: 9999,
} as const;`,
        `// [paseo-ios15] sky redesign: border radius
export const BORDER_RADIUS = {
  none: 0,
  sm: 2,
  base: 4,
  md: 6,
  lg: 10,
  xl: 14,
  "2xl": 20,
  full: 9999,
} as const;`,
        "border radius (sky)",
      ],
      [
        `const lightShadow = {
  sm: {
    shadowColor: "rgba(0, 0, 0, 0.08)",
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 8,
    elevation: 2,
  },
  md: {
    shadowColor: "rgba(0, 0, 0, 0.04)",
    shadowOffset: { width: 0, height: 4 },
    shadowRadius: 16,
    elevation: 4,
  },`,
        `const lightShadow = {
  sm: {
    shadowColor: "rgba(15, 23, 42, 0.06)",
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 10,
    elevation: 2,
  },
  md: {
    shadowColor: "rgba(15, 23, 42, 0.08)",
    shadowOffset: { width: 0, height: 6 },
    shadowRadius: 20,
    elevation: 4,
  },`,
        "light shadow sm/md (sky)",
      ],
      [
        `    name: "dark",
    group: "primary",
    unistylesName: "dark",
    theme: darkTheme,
    swatch: "#2D8B62",`,
        `    name: "dark",
    group: "primary",
    unistylesName: "dark",
    theme: darkTheme,
    swatch: "#0284C7",`,
        "dark theme swatch (sky)",
      ],
      [
        `export function getNextThemePreference(current: ThemePreference): ThemePreference {
  const currentIndex = THEME_OPTIONS.findIndex((option) => option.name === current);
  const nextIndex = (currentIndex + 1) % THEME_OPTIONS.length;
  return THEME_OPTIONS[nextIndex]?.name ?? THEME_OPTIONS[0].name;
}`,
        `export function getNextThemePreference(current: ThemePreference): ThemePreference {
  const currentIndex = THEME_OPTIONS.findIndex((option) => option.name === current);
  const nextIndex = (currentIndex + 1) % THEME_OPTIONS.length;
  return THEME_OPTIONS[nextIndex]?.name ?? THEME_OPTIONS[0].name;
}

// [paseo-ios15] sky redesign: user bubble color helper
export function skyUserBubbleColor(theme: { colorScheme: "light" | "dark"; colors: { surface0: string; surface3: string } }): string {
  if (theme.colorScheme === "light") return "#E0F2FE";
  if (theme.colors.surface0 === "#0F1419") return "#12324A"; // 仅默认 dark（晴空暗色）
  return theme.colors.surface3; // 其它暗色变体保持上游
}`,
        "skyUserBubbleColor helper",
      ],
    ],
    "[sky] theme tokens"
  );

  // 2. User message bubble (src/components/message.tsx).
  patchStrictFile(
    path.join(srcRoot, "components", "message.tsx"),
    "[paseo-ios15] sky redesign",
    [
      [
        `import { ICON_SIZE, type Theme } from "@/styles/theme";`,
        `import { ICON_SIZE, skyUserBubbleColor, type Theme } from "@/styles/theme";`,
        "message.tsx skyUserBubbleColor import",
      ],
      [
        `  bubble: {
    backgroundColor: theme.colors.surface3,
    borderRadius: theme.borderRadius["2xl"],
    borderTopRightRadius: theme.borderRadius.sm,
    paddingHorizontal: theme.spacing[4],
    paddingVertical: theme.spacing[4],
    minWidth: 0,
    flexShrink: 1,
  },`,
        `  // [paseo-ios15] sky redesign: user bubble
  bubble: {
    backgroundColor: skyUserBubbleColor(theme),
    borderRadius: theme.borderRadius["2xl"],
    borderTopRightRadius: 6,
    paddingHorizontal: theme.spacing[3.5],
    paddingVertical: theme.spacing[3],
    minWidth: 0,
    flexShrink: 1,
  },`,
        "user bubble style (sky)",
      ],
    ],
    "[sky] user bubble"
  );

  // 3. EdgeFade backdrop for the user bubble (src/components/ui/edge-fade.tsx).
  patchStrictFile(
    path.join(srcRoot, "components", "ui", "edge-fade.tsx"),
    "[paseo-ios15] sky redesign",
    [
      [
        `import type { Theme } from "@/styles/theme";`,
        `import { skyUserBubbleColor, type Theme } from "@/styles/theme";`,
        "edge-fade.tsx skyUserBubbleColor import",
      ],
      [
        `type EdgeFadeBackdrop = "surface0" | "surfaceWorkspace" | "surface3";`,
        `// [paseo-ios15] sky redesign: userBubble backdrop
type EdgeFadeBackdrop = "surface0" | "surfaceWorkspace" | "surface3" | "userBubble";`,
        "EdgeFadeBackdrop userBubble variant",
      ],
      [
        `const backdropColorMappings: Record<EdgeFadeBackdrop, (theme: Theme) => { color: string }> = {
  surface3: (theme) => ({ color: theme.colors.surface3 }),
  surface0: (theme) => ({ color: theme.colors.surface0 }),
  surfaceWorkspace: (theme) => ({ color: theme.colors.surfaceWorkspace }),
};`,
        `const backdropColorMappings: Record<EdgeFadeBackdrop, (theme: Theme) => { color: string }> = {
  surface3: (theme) => ({ color: theme.colors.surface3 }),
  surface0: (theme) => ({ color: theme.colors.surface0 }),
  surfaceWorkspace: (theme) => ({ color: theme.colors.surfaceWorkspace }),
  userBubble: (theme) => ({ color: skyUserBubbleColor(theme) }),
};`,
        "userBubble backdrop color mapping",
      ],
    ],
    "[sky] edge-fade backdrop"
  );

  // 4. Long-message fade uses the same color as the bubble (src/components/user-message/index.tsx).
  patchStrictFile(
    path.join(srcRoot, "components", "user-message", "index.tsx"),
    'backdrop="userBubble"',
    [
      [
        `          <EdgeFade edge="bottom" solidFraction={0} backdrop="surface3" style={styles.fade} />`,
        // No JSX comment here: this element sits inside `cond ? ( ... ) : null`, where a
        // sibling `{/* */}` would be a syntax error. The "userBubble" backdrop is the marker.
        `          <EdgeFade edge="bottom" solidFraction={0} backdrop="userBubble" style={styles.fade} />`,
        "MessagePreview fade backdrop",
      ],
    ],
    "[sky] user-message fade"
  );
}

// R20: press feedback and 120Hz are style-independent, so they apply unconditionally. Anchors and
// the "[paseo-ios15] sky redesign" marker stay identical to R19 so re-runs remain idempotent.
function patchPressFeedbackAnd120Hz() {
  const srcRoot = path.join(appDir, "src");

  // Composer: press feedback + floating card shadow (src/composer/input/input.tsx).
  patchStrictFile(
    path.join(srcRoot, "composer", "input", "input.tsx"),
    "[paseo-ios15] sky redesign",
    [
      [
        `function VoiceButtonTooltip({`,
        `// [paseo-ios15] sky redesign: press feedback
function skyPressInHaptic() {
  if (supportsTouchHaptics) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
}

function VoiceButtonTooltip({`,
        "skyPressInHaptic helper",
      ],
      [
        `      <TooltipTrigger
        onPress={onVoicePress}
        disabled={!isDictationStartEnabled}`,
        `      <TooltipTrigger
        onPress={onVoicePress}
        onPressIn={skyPressInHaptic}
        disabled={!isDictationStartEnabled}`,
        "voice button press-in haptic",
      ],
      [
        `      <TooltipTrigger
        onPress={canPressLoadingButton ? onSubmitLoadingPress : onDefaultSendAction}
        onLongPress={canPressLoadingButton ? undefined : onLongPressSend}`,
        `      <TooltipTrigger
        onPress={canPressLoadingButton ? onSubmitLoadingPress : onDefaultSendAction}
        onPressIn={skyPressInHaptic}
        onLongPress={canPressLoadingButton ? undefined : onLongPressSend}`,
        "send button press-in haptic",
      ],
      [
        `        Boolean(pressed) && isDictating && styles.discPressed,
        !isDictationStartEnabled && styles.buttonDisabled,
      ],`,
        `        Boolean(pressed) && isDictating && styles.discPressed,
        Boolean(pressed) && styles.skyPressedScale,
        !isDictationStartEnabled && styles.buttonDisabled,
      ],`,
        "voice button pressed scale",
      ],
      [
        `  inputWrapperCompact: {
    ...theme.shadow.sm,
  },`,
        `  inputWrapperCompact: {
    ...theme.shadow.md, shadowOpacity: 1,
  },`,
        "composer card shadow md",
      ],
      [
        `  discPressed: {
    opacity: 0.7,
  },`,
        `  discPressed: {
    opacity: 0.7,
    transform: [{ scale: 0.92 }],
  },
  skyPressedScale: {
    transform: [{ scale: 0.92 }],
  },`,
        "send/voice pressed scale styles",
      ],
    ],
    "[sky] composer shadow + press feedback"
  );

  // 120Hz on iPhone 13 Pro (packages/app/app.config.js).
  patchStrictFile(
    path.join(appDir, "app.config.js"),
    "[paseo-ios15] sky redesign",
    [
      [
        `        ITSAppUsesNonExemptEncryption: false,`,
        `        ITSAppUsesNonExemptEncryption: false,
        // [paseo-ios15] sky redesign: 120Hz
        CADisableMinimumFrameDurationOnPhone: true,`,
        "CADisableMinimumFrameDurationOnPhone infoPlist key",
      ],
    ],
    "[sky] 120Hz infoPlist"
  );
}

// R20: "墨" (Ink & Glass) — UI-only redesign. Gated by ENABLE_INK_REDESIGN; every sub-patch is
// strict (missing anchor throws) and carries the "[paseo-ios15] ink redesign" marker for idempotency.
const ENABLE_INK_REDESIGN = false;

function patchInkRedesign() {
  if (!ENABLE_INK_REDESIGN) {
    console.log("[ink] disabled");
    return;
  }
  const srcRoot = path.join(appDir, "src");

  // 1. Theme tokens + user-bubble color helpers (src/styles/theme.ts).
  patchStrictFile(
    path.join(srcRoot, "styles", "theme.ts"),
    "[paseo-ios15] ink redesign",
    [
      [
        `const lightSemanticColors = buildLightSemanticColors({
  surface0: "#ffffff",
  surface1: "#fafafa",
  surface2: "#f4f4f5",
  surface3: "#e4e4e7",
  surface4: "#d4d4d8",
  surfaceSidebar: "#f4f4f5",
  foreground: "#1a1a1e",
  foregroundMuted: "#71717a",
  foregroundExtraMuted: "#a1a1aa",
  border: "#e4e4e7",
  borderAccent: "#ececf1",
  accent: "#20744A",
  accentBright: "#239956",
  accentForeground: "#ffffff",
  primary: "#18181b",
  primaryForeground: "#fafafa",
  destructive: "#b04138",
  terminalBlack: "#1a1a1e",
  terminalBrightBlack: "#3f3f46",
});`,
        `// [paseo-ios15] ink redesign: light semantic colors
const lightSemanticColors = buildLightSemanticColors({
  surface0: "#FAFAFA",
  surface1: "#FFFFFF",
  surface2: "#F2F2F2",
  surface3: "#E8E8E8",
  surface4: "#D4D4D4",
  surfaceSidebar: "#F5F5F5",
  surfaceSidebarSelected: "#E0E0E0",
  foregroundSidebarSelected: "#0A0A0A",
  foreground: "#0A0A0A",
  foregroundMuted: "#6B6B6B",
  foregroundExtraMuted: "#A3A3A3",
  border: "#EBEBEB",
  borderAccent: "#E3E3E3",
  accent: "#0A0A0A",
  accentBright: "#2563EB",
  accentForeground: "#FFFFFF",
  primary: "#0A0A0A",
  primaryForeground: "#FAFAFA",
  destructive: "#b04138",
  terminalBlack: "#1a1a1e",
  terminalBrightBlack: "#3f3f46",
});`,
        "light semantic colors (ink)",
      ],
      [
        `const paseoDarkColors = buildDarkSemanticColors({
  surface0: "#181B1A",
  surface1: "#1E2120",
  surface2: "#272A29",
  surface3: "#434645",
  surface4: "#595B5B",
  surfaceSidebar: "#141716",
  foregroundMuted: "#A1A5A4",
  foregroundExtraMuted: "#717574",
  border: "#252B2A",
  borderAccent: "#2F3534",
  accent: "#20744A",
  accentBright: "#7ccba0",
  destructive: "#c64f43", // warm red, hue ~7 — reads as red (not pink) against the green tint
  terminalBlack: "#141716",
  terminalBrightBlack: "#434645",
});`,
        `const paseoDarkColors = buildDarkSemanticColors({
  surface0: "#0A0A0A",
  surface1: "#141414",
  surface2: "#1C1C1C",
  surface3: "#2A2A2A",
  surface4: "#3A3A3A",
  surfaceSidebar: "#050505",
  surfaceSidebarSelected: "#1F1F1F",
  foregroundSidebarSelected: "#FAFAFA",
  foregroundMuted: "#A3A3A3",
  foregroundExtraMuted: "#6B6B6B",
  border: "#1F1F1F",
  borderAccent: "#262626",
  accent: "#FAFAFA",
  accentBright: "#60A5FA",
  accentForeground: "#0A0A0A",
  destructive: "#c64f43", // warm red, hue ~7 — reads as red (not pink) against the green tint
  terminalBlack: "#050505",
  terminalBrightBlack: "#3A3A3A",
});`,
        "default dark semantic colors (ink)",
      ],
      [
        `export const BORDER_RADIUS = {
  none: 0,
  sm: 2,
  base: 4,
  md: 6,
  lg: 8,
  xl: 12,
  "2xl": 16,
  full: 9999,
} as const;`,
        `// [paseo-ios15] ink redesign: border radius
export const BORDER_RADIUS = {
  none: 0,
  sm: 2,
  base: 4,
  md: 6,
  lg: 12,
  xl: 16,
  "2xl": 22,
  full: 9999,
} as const;`,
        "border radius (ink)",
      ],
      [
        `const lightShadow = {
  sm: {
    shadowColor: "rgba(0, 0, 0, 0.08)",
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 8,
    elevation: 2,
  },
  md: {
    shadowColor: "rgba(0, 0, 0, 0.04)",
    shadowOffset: { width: 0, height: 4 },
    shadowRadius: 16,
    elevation: 4,
  },`,
        `const lightShadow = {
  sm: {
    shadowColor: "rgba(0, 0, 0, 0.06)",
    shadowOffset: { width: 0, height: 1 },
    shadowRadius: 3,
    elevation: 2,
  },
  md: {
    shadowColor: "rgba(0, 0, 0, 0.10)",
    shadowOffset: { width: 0, height: 8 },
    shadowRadius: 24,
    elevation: 4,
  },`,
        "light shadow sm/md (ink)",
      ],
      [
        `    name: "dark",
    group: "primary",
    unistylesName: "dark",
    theme: darkTheme,
    swatch: "#2D8B62",`,
        `    name: "dark",
    group: "primary",
    unistylesName: "dark",
    theme: darkTheme,
    swatch: "#0A0A0A",`,
        "dark theme swatch (ink)",
      ],
      [
        `export function getNextThemePreference(current: ThemePreference): ThemePreference {
  const currentIndex = THEME_OPTIONS.findIndex((option) => option.name === current);
  const nextIndex = (currentIndex + 1) % THEME_OPTIONS.length;
  return THEME_OPTIONS[nextIndex]?.name ?? THEME_OPTIONS[0].name;
}`,
        `export function getNextThemePreference(current: ThemePreference): ThemePreference {
  const currentIndex = THEME_OPTIONS.findIndex((option) => option.name === current);
  const nextIndex = (currentIndex + 1) % THEME_OPTIONS.length;
  return THEME_OPTIONS[nextIndex]?.name ?? THEME_OPTIONS[0].name;
}

// [paseo-ios15] ink redesign: user bubble color helpers
export function inkUserBubbleColor(theme: { colorScheme: "light" | "dark"; colors: { surface0: string; surface3: string } }): string {
  if (theme.colorScheme === "light") return "#0A0A0A";
  if (theme.colors.surface0 === "#0A0A0A") return "#F5F5F5"; // 仅默认 dark
  return theme.colors.surface3;
}
export function inkUserBubbleTextColor(theme: { colorScheme: "light" | "dark"; colors: { surface0: string; foreground: string } }): string {
  if (theme.colorScheme === "light") return "#FAFAFA";
  if (theme.colors.surface0 === "#0A0A0A") return "#0A0A0A";
  return theme.colors.foreground;
}`,
        "inkUserBubbleColor / inkUserBubbleTextColor helpers",
      ],
    ],
    "[ink] theme tokens"
  );

  // 2. User message bubble (src/components/message.tsx).
  patchStrictFile(
    path.join(srcRoot, "components", "message.tsx"),
    "[paseo-ios15] ink redesign",
    [
      [
        `import { ICON_SIZE, type Theme } from "@/styles/theme";`,
        `import { ICON_SIZE, inkUserBubbleColor, inkUserBubbleTextColor, type Theme } from "@/styles/theme";`,
        "message.tsx ink bubble color imports",
      ],
      [
        `  bubble: {
    backgroundColor: theme.colors.surface3,
    borderRadius: theme.borderRadius["2xl"],
    borderTopRightRadius: theme.borderRadius.sm,
    paddingHorizontal: theme.spacing[4],
    paddingVertical: theme.spacing[4],
    minWidth: 0,
    flexShrink: 1,
  },`,
        `  // [paseo-ios15] ink redesign: user bubble
  bubble: {
    backgroundColor: inkUserBubbleColor(theme),
    borderRadius: theme.borderRadius["2xl"],
    borderTopRightRadius: 6,
    paddingHorizontal: theme.spacing[3.5],
    paddingVertical: theme.spacing[3],
    minWidth: 0,
    flexShrink: 1,
  },`,
        "user bubble style (ink)",
      ],
      [
        `  text: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.content,
    ...(isWeb`,
        `  text: {
    color: inkUserBubbleTextColor(theme),
    fontSize: theme.fontSize.content,
    lineHeight: Math.round(theme.fontSize.content * 1.5),
    ...(isWeb`,
        "user bubble text color + line height (ink)",
      ],
    ],
    "[ink] user bubble"
  );

  // 3. EdgeFade backdrop for the user bubble (src/components/ui/edge-fade.tsx).
  patchStrictFile(
    path.join(srcRoot, "components", "ui", "edge-fade.tsx"),
    "[paseo-ios15] ink redesign",
    [
      [
        `import type { Theme } from "@/styles/theme";`,
        `import { inkUserBubbleColor, type Theme } from "@/styles/theme";`,
        "edge-fade.tsx inkUserBubbleColor import",
      ],
      [
        `type EdgeFadeBackdrop = "surface0" | "surfaceWorkspace" | "surface3";`,
        `// [paseo-ios15] ink redesign: userBubble backdrop
type EdgeFadeBackdrop = "surface0" | "surfaceWorkspace" | "surface3" | "userBubble";`,
        "EdgeFadeBackdrop userBubble variant (ink)",
      ],
      [
        `  surfaceWorkspace: (theme) => ({ color: theme.colors.surfaceWorkspace }),
};`,
        `  surfaceWorkspace: (theme) => ({ color: theme.colors.surfaceWorkspace }),
  userBubble: (theme) => ({ color: inkUserBubbleColor(theme) }),
};`,
        "userBubble backdrop color mapping (ink)",
      ],
    ],
    "[ink] edge-fade backdrop"
  );

  // 4. Long-message fade + expand control on the black bubble (src/components/user-message/index.tsx).
  patchStrictFile(
    path.join(srcRoot, "components", "user-message", "index.tsx"),
    "[paseo-ios15] ink redesign",
    [
      [
        `import { EdgeFade } from "@/components/ui/edge-fade";`,
        `import { EdgeFade } from "@/components/ui/edge-fade";
import { inkUserBubbleTextColor } from "@/styles/theme";`,
        "user-message inkUserBubbleTextColor import",
      ],
      [
        `          <EdgeFade edge="bottom" solidFraction={0} backdrop="surface3" style={styles.fade} />`,
        // No JSX comment here: this element sits inside `cond ? ( ... ) : null`, where a
        // sibling `{/* */}` would be a syntax error. The "userBubble" backdrop is the marker.
        `          <EdgeFade edge="bottom" solidFraction={0} backdrop="userBubble" style={styles.fade} />`,
        "MessagePreview fade backdrop (ink)",
      ],
      [
        `          style={[styles.toggle, expanded && styles.expandedToggle]}
          accessibilityState={accessibilityState}`,
        `          style={[styles.toggle, expanded && styles.expandedToggle]}
          textStyle={styles.toggleText}
          accessibilityState={accessibilityState}`,
        "expand toggle textStyle (ink)",
      ],
      [
        `  toggle: { alignSelf: "flex-start", paddingHorizontal: 0, minHeight: 0, borderWidth: 0 },
  expandedToggle:`,
        `  toggle: { alignSelf: "flex-start", paddingHorizontal: 0, minHeight: 0, borderWidth: 0 },
  // [paseo-ios15] ink redesign: expand control stays legible on the black user bubble
  toggleText: { color: inkUserBubbleTextColor(theme), opacity: 0.8 },
  expandedToggle:`,
        "toggleText style (ink)",
      ],
    ],
    "[ink] user-message fade"
  );

  // 5. Send button -> black/white, overriding patchSendButtonLightBlue (src/composer/input/input.tsx).
  patchStrictFile(
    path.join(srcRoot, "composer", "input", "input.tsx"),
    "[paseo-ios15] ink redesign",
    [
      [
        `  // [paseo-ios15] send button light blue
  sendButtonDisc: {
    width: TOOLBAR_DISC_SIZE,
    height: TOOLBAR_DISC_SIZE,
    borderRadius: theme.borderRadius.full,
    backgroundColor: "#38BDF8",`,
        `  // [paseo-ios15] send button light blue
  // [paseo-ios15] ink redesign
  sendButtonDisc: {
    width: TOOLBAR_DISC_SIZE,
    height: TOOLBAR_DISC_SIZE,
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.accent,`,
        "sendButtonDisc background (ink)",
      ],
      [
        `  sendButtonDiscLabeled: {
    minWidth: TOOLBAR_DISC_SIZE,
    height: TOOLBAR_DISC_SIZE,
    paddingHorizontal: theme.spacing[3],
    borderRadius: theme.borderRadius.full,
    backgroundColor: "#38BDF8",`,
        `  sendButtonDiscLabeled: {
    minWidth: TOOLBAR_DISC_SIZE,
    height: TOOLBAR_DISC_SIZE,
    paddingHorizontal: theme.spacing[3],
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.accent,`,
        "sendButtonDiscLabeled background (ink)",
      ],
      [
        `  sendButtonLabel: {
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.medium,
    color: "#FFFFFF",`,
        `  sendButtonLabel: {
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.accentForeground,`,
        "sendButtonLabel color (ink)",
      ],
      [
        `const iconAccentForegroundMapping = (theme: Theme) => ({ color: "#FFFFFF" });`,
        `const iconAccentForegroundMapping = (theme: Theme) => ({ color: theme.colors.accentForeground });`,
        "iconAccentForegroundMapping color (ink)",
      ],
    ],
    "[ink] send button"
  );

  // 6. Markdown typography (src/components/markdown/styles.ts).
  patchStrictFile(
    path.join(srcRoot, "components", "markdown", "styles.ts"),
    "[paseo-ios15] ink redesign",
    [
      [
        `  const paragraph = {
    fontSize,
    fontFamily: theme.fontFamily.ui,
    lineHeight: Math.round(fontSize * 1.4),`,
        `  // [paseo-ios15] ink redesign: airier vertical rhythm
  const paragraph = {
    fontSize,
    fontFamily: theme.fontFamily.ui,
    lineHeight: Math.round(fontSize * 1.6),`,
        "paragraph line height (ink)",
      ],
      [
        `  const heading = (scale: number) => ({
    ...paragraph,
    fontSize: Math.round(fontSize * scale),
    lineHeight: Math.round(fontSize * scale * 1.3),`,
        `  const heading = (scale: number) => ({
    ...paragraph,
    fontSize: Math.round(fontSize * scale),
    lineHeight: Math.round(fontSize * scale * 1.25),`,
        "heading line height (ink)",
      ],
      [
        `      h1: heading(1.6),
      h2: heading(1.4),
      h3: heading(1.2),`,
        `      h1: heading(1.5),
      h2: heading(1.3),
      h3: heading(1.15),`,
        "heading scales (ink)",
      ],
      [
        `        bulletColor: theme.colors.foregroundMuted,
        markerColor: theme.colors.foregroundMuted,`,
        `        bulletColor: theme.colors.foreground,
        markerColor: theme.colors.foreground,`,
        "list bullet/marker colors (ink)",
      ],
      [
        `        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.surface2,
        borderWidth: 3,
        padding: 12,`,
        `        backgroundColor: "transparent",
        borderColor: theme.colors.surface4,
        borderWidth: 2,
        padding: 4,`,
        "blockquote surface (ink)",
      ],
      [
        `        backgroundColor: theme.colors.surface2,
        borderColor: "transparent",
      },
      codeBlock: {`,
        `        backgroundColor: theme.colors.surface2,
        borderColor: theme.colors.borderAccent,
      },
      codeBlock: {`,
        "inline code border (ink)",
      ],
      [
        `        backgroundColor: theme.colors.surface2,
        borderColor: theme.colors.border,
        borderRadius: 8,
        padding: 12,`,
        `        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.borderAccent,
        borderRadius: 14,
        padding: 14,`,
        "code block surface (ink)",
      ],
    ],
    "[ink] markdown typography"
  );

  // 7. Composer pills -> capsule (src/composer/pill-styles.ts). No shadow: the track's horizontal
  // ScrollView would clip it.
  patchStrictFile(
    path.join(srcRoot, "composer", "pill-styles.ts"),
    "[paseo-ios15] ink redesign",
    [
      [
        `    // Match the composer's 16px tangent point. The 32px floor prevents short labels from
    // clamping the radius and pulling the point where the curve meets the straight edge inward.
    borderRadius: theme.borderRadius["2xl"],`,
        `    // [paseo-ios15] ink redesign: capsule pill
    // Match the composer's 16px tangent point. The 32px floor prevents short labels from
    // clamping the radius and pulling the point where the curve meets the straight edge inward.
    borderRadius: theme.borderRadius.full,`,
        "composer pill borderRadius full (ink)",
      ],
      [
        `  label: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },`,
        `  label: {
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foregroundMuted,
  },`,
        "composer pill label weight (ink)",
      ],
    ],
    "[ink] composer pill"
  );

  // 8. Header title weight (src/components/headers/compact-header.tsx).
  patchStrictFile(
    path.join(srcRoot, "components", "headers", "compact-header.tsx"),
    "[paseo-ios15] ink redesign",
    [
      [
        `  title: {
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
    textAlign: "left",
  },`,
        `  // [paseo-ios15] ink redesign: weightier header title
  title: {
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.semibold,
    letterSpacing: -0.2,
    color: theme.colors.foreground,
    textAlign: "left",
  },`,
        "compact header title (ink)",
      ],
      [
        `  singleLineTitle: {
    fontSize: theme.fontSize.lg,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
    textAlign: "left",
  },`,
        `  singleLineTitle: {
    fontSize: theme.fontSize.lg,
    fontWeight: theme.fontWeight.semibold,
    letterSpacing: -0.2,
    color: theme.colors.foreground,
    textAlign: "left",
  },`,
        "compact header singleLineTitle (ink)",
      ],
    ],
    "[ink] compact header title"
  );
}

// R18: hide the realtime voice mode disc while the daemon reports voice mode off. Only an
// explicit `enabled === false` hides it; a missing capability (old daemon, before server_info)
// keeps upstream behavior. With no voice mode, MessageInput puts a disabled Send in the disc.
function patchHideVoiceModeWhenDisabled() {
  patchStrictFile(
    path.join(appDir, "src", "composer", "index.tsx"),
    "[paseo-ios15] hide voice mode when disabled",
    [
      [
        `function offersVoiceMode(input: {
  isVoiceModeForAgent: boolean;
  hasAgent: boolean;
  isAgentRunning: boolean;
  showVoice: boolean;
}): boolean {
  return input.showVoice && !input.isVoiceModeForAgent && input.hasAgent && !input.isAgentRunning;
}`,
        `function offersVoiceMode(input: {
  isVoiceModeForAgent: boolean;
  hasAgent: boolean;
  isAgentRunning: boolean;
  showVoice: boolean;
  isVoiceModeEnabledOnHost: boolean;
}): boolean {
  return (
    input.showVoice &&
    input.isVoiceModeEnabledOnHost &&
    !input.isVoiceModeForAgent &&
    input.hasAgent &&
    !input.isAgentRunning
  );
}`,
        "offersVoiceMode requires voice mode enabled on host",
      ],
      [
        `  const isVoiceModeForAgent = resolveIsVoiceModeForAgent(voice, serverId, agentId);
`,
        `  const isVoiceModeForAgent = resolveIsVoiceModeForAgent(voice, serverId, agentId);
  // [paseo-ios15] hide voice mode when disabled: only an explicit false from the daemon hides it.
  const isVoiceModeEnabledOnHost = useSessionStore(
    (state) => state.sessions[serverId]?.serverInfo?.capabilities?.voice?.voice?.enabled !== false,
  );
`,
        "isVoiceModeEnabledOnHost selector",
      ],
      [
        `      offersVoiceMode({
        isVoiceModeForAgent,
        hasAgent,
        isAgentRunning,
        showVoice: mode.showVoice,
      }) ? (`,
        `      offersVoiceMode({
        isVoiceModeForAgent,
        hasAgent,
        isAgentRunning,
        showVoice: mode.showVoice,
        isVoiceModeEnabledOnHost,
      }) ? (`,
        "voiceModeContent passes isVoiceModeEnabledOnHost",
      ],
      [
        `      isVoiceModeForAgent,
      isVoiceSwitching,
      mode.showVoice,
      realtimeVoiceButtonStyle,`,
        `      isVoiceModeForAgent,
      isVoiceModeEnabledOnHost,
      isVoiceSwitching,
      mode.showVoice,
      realtimeVoiceButtonStyle,`,
        "voiceModeContent deps include isVoiceModeEnabledOnHost",
      ],
    ],
    "hide voice mode when disabled"
  );
}

// R21: phone-side live dictation. Assets live in hybrid-patches/live-dictation and are copied
// into packages/app/src/live-dictation. Nothing here touches the upstream dictation flow; when
// the setting is off (the default) or no API key is saved, the mic behaves exactly like R18.
function patchLiveDictation() {
  const srcRoot = path.join(appDir, "src");
  const patchRoot = path.join(HYBRID_PATCHES_DIR, "live-dictation");
  if (!fs.existsSync(patchRoot)) {
    throw new Error("[hybrid] Missing live dictation patch assets: " + patchRoot);
  }
  const destRoot = path.join(srcRoot, "live-dictation");
  const copiedFiles = [
    "providers/types.ts",
    "providers/doubao.ts",
    "providers/index.ts",
    "settings.ts",
    "use-live-dictation.ts",
    "live-mic-icon.tsx",
    "live-dictation-settings.tsx",
  ];
  fs.mkdirSync(destRoot, { recursive: true });
  for (const rel of copiedFiles) {
    const source = path.join(patchRoot, rel);
    if (!fs.existsSync(source)) {
      throw new Error("[hybrid] Missing live dictation patch asset: " + source);
    }
    const dest = path.join(destRoot, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(source, dest);
  }
  console.log("[hybrid] Copied live dictation (" + copiedFiles.length + " file(s)) -> " + path.relative(repoDir, destRoot));

  patchStrictFile(
    path.join(srcRoot, "screens", "settings", "voice", "voice-page.tsx"),
    "[paseo-ios15] live dictation",
    [
      [
        `import { useHostRuntimeIsConnected } from "@/runtime/host-runtime";`,
        `import { useHostRuntimeIsConnected } from "@/runtime/host-runtime";
// [paseo-ios15] live dictation: local card, rendered even when the host is offline.
import { LiveDictationSettingsCard } from "@/live-dictation/live-dictation-settings";`,
        "live dictation settings import",
      ],
      [
        `export function HostVoicePage({ serverId }: { serverId: string }) {`,
        `function HostVoicePageInner({ serverId }: { serverId: string }) {`,
        "rename HostVoicePage to inner",
      ],
      [
        `const styles = StyleSheet.create((theme) => ({
  loading: {
    paddingVertical: theme.spacing[8],
    alignItems: "center",
  },
  spinnerColor: {
    color: theme.colors.foregroundMuted,
  },
}));`,
        `const styles = StyleSheet.create((theme) => ({
  loading: {
    paddingVertical: theme.spacing[8],
    alignItems: "center",
  },
  spinnerColor: {
    color: theme.colors.foregroundMuted,
  },
}));

// [paseo-ios15] live dictation: wrapper keeps the local card above every host state.
export function HostVoicePage({ serverId }: { serverId: string }) {
  return (
    <View>
      <LiveDictationSettingsCard />
      <HostVoicePageInner serverId={serverId} />
    </View>
  );
}`,
        "live dictation settings wrapper",
      ],
    ],
    "live dictation settings card"
  );

  patchStrictFile(
    path.join(srcRoot, "composer", "input", "input.tsx"),
    "// [paseo-ios15] live dictation",
    [
      [
        `import { useDictation } from "@/hooks/use-dictation";`,
        `import { useDictation } from "@/hooks/use-dictation";
// [paseo-ios15] live dictation
import { useLiveDictation } from "@/live-dictation/use-live-dictation";
import { LiveMicIcon } from "@/live-dictation/live-mic-icon";`,
        "live dictation imports",
      ],
      [
        `function VoiceButtonIcon({
  hovered,
  isDictating,
  isMutedRealtime,
  glyph,
  discGlyphSize,
}: {
  hovered: boolean;
  isDictating: boolean;
  isMutedRealtime: boolean;
  glyph: ToolbarGlyph;
  discGlyphSize: number;
}) {
  if (isDictating) {`,
        `function VoiceButtonIcon({
  hovered,
  isDictating,
  isMutedRealtime,
  glyph,
  discGlyphSize,
  liveActive,
  liveVolume,
}: {
  hovered: boolean;
  isDictating: boolean;
  isMutedRealtime: boolean;
  glyph: ToolbarGlyph;
  discGlyphSize: number;
  liveActive: boolean;
  liveVolume: number;
}) {
  // [paseo-ios15] live dictation: animated disc replaces the upstream recording square.
  if (liveActive) {
    return <LiveMicIcon volume={liveVolume} />;
  }
  if (isDictating) {`,
        "VoiceButtonIcon accepts live recording state",
      ],
      [
        `    const renderVoiceButtonIcon = useCallback(
      ({ hovered }: { hovered?: boolean }) => (
        <VoiceButtonIcon
          hovered={Boolean(hovered)}
          isDictating={isDictating}
          isMutedRealtime={Boolean(isRealtimeVoiceForCurrentAgent && voice?.isMuted)}
          glyph={toolbarGlyph}
          discGlyphSize={discGlyphSize}
        />
      ),
      [isDictating, isRealtimeVoiceForCurrentAgent, voice?.isMuted, toolbarGlyph, discGlyphSize],
    );`,
        `    const renderVoiceButtonIcon = useCallback(
      ({ hovered }: { hovered?: boolean }) => (
        <VoiceButtonIcon
          hovered={Boolean(hovered)}
          isDictating={isDictating}
          isMutedRealtime={Boolean(isRealtimeVoiceForCurrentAgent && voice?.isMuted)}
          glyph={toolbarGlyph}
          discGlyphSize={discGlyphSize}
          liveActive={live.isActive}
          liveVolume={live.volume}
        />
      ),
      [
        isDictating,
        isRealtimeVoiceForCurrentAgent,
        voice?.isMuted,
        toolbarGlyph,
        discGlyphSize,
        live.isActive,
        live.volume,
      ],
    );`,
        "renderVoiceButtonIcon passes live state",
      ],
      [
        `    const canConfirmDictation = useCallback(() => client?.isConnected ?? false, [client]);
    const isConnected = client?.isConnected ?? false;
    const isDictationStartEnabled = computeIsDictationStartEnabled(
      isReadyForDictation,
      isConnected,
      disabled,
    );`,
        `    const canConfirmDictation = useCallback(() => client?.isConnected ?? false, [client]);
    const isConnected = client?.isConnected ?? false;

    // [paseo-ios15] live dictation: phone-side streaming ASR, independent of the daemon.
    const liveSessionRef = useRef<{
      base: string;
      pad: string;
      // Length of the recognised text already absorbed into base (after a manual edit).
      offset: number;
      writtenValue: string;
      writtenLen: number;
    } | null>(null);
    const applyLiveText = useCallback(
      (fullText: string) => {
        const session = liveSessionRef.current;
        if (!session) return;
        const current = valueRef.current;
        if (current !== session.writtenValue) {
          // The user edited the box mid-dictation: keep their text as the new base and only
          // append recognised text that was not written yet (R22: avoids duplicating it).
          session.base = current;
          session.pad = current.length > 0 && /[A-Za-z0-9]$/.test(current) ? " " : "";
          session.offset = session.writtenLen;
        }
        const tail = fullText.slice(Math.min(session.offset, fullText.length));
        const next = session.base + (tail ? session.pad + tail : "");
        if (next !== current) replaceText(next);
        session.writtenValue = valueRef.current;
        session.writtenLen = fullText.length;
      },
      [replaceText],
    );
    const live = useLiveDictation({
      onText: applyLiveText,
      onFinish: (finalText) => {
        applyLiveText(finalText);
        liveSessionRef.current = null;
      },
      onError: (error) => {
        toast.error("实时听写失败：" + error.message);
      },
    });
    const handleLiveVoicePress = useCallback(() => {
      if (live.isActive) {
        live.stop();
        return;
      }
      const base = valueRef.current;
      liveSessionRef.current = {
        base,
        pad: base.length > 0 && /[A-Za-z0-9]$/.test(base) ? " " : "",
        offset: 0,
        writtenValue: base,
        writtenLen: 0,
      };
      live.start();
    }, [live]);
    const isDictationStartEnabled = live.isAvailable
      ? !disabled
      : computeIsDictationStartEnabled(
          isReadyForDictation,
          isConnected,
          disabled,
        );`,
        "useLiveDictation and local text insertion",
      ],
      [
        `    const handleVoicePress = useCallback(
      () =>
        handleVoicePressImpl({
          isRealtimeVoiceForCurrentAgent,
          voice,
          isDictating,
          cancelDictation,
          startDictationIfAvailable,
        }),
      [
        cancelDictation,
        isDictating,
        isRealtimeVoiceForCurrentAgent,
        startDictationIfAvailable,
        voice,
      ],
    );`,
        `    const handleVoicePress = useCallback(
      () => {
        // [paseo-ios15] live dictation: local streaming when available, upstream otherwise.
        if (!isRealtimeVoiceForCurrentAgent && live.isAvailable) {
          handleLiveVoicePress();
          return;
        }
        return handleVoicePressImpl({
          isRealtimeVoiceForCurrentAgent,
          voice,
          isDictating,
          cancelDictation,
          startDictationIfAvailable,
        });
      },
      [
        cancelDictation,
        handleLiveVoicePress,
        isDictating,
        isRealtimeVoiceForCurrentAgent,
        live.isAvailable,
        startDictationIfAvailable,
        voice,
      ],
    );`,
        "mic press routes to live dictation",
      ],
      [
        `    const handleSendMessage = useCallback(() => {
      const liveValue = textInputRef.current?.getText() ?? valueRef.current;`,
        `    const handleSendMessage = useCallback(() => {
      // [paseo-ios15] live dictation: drop late results, send what is in the box right now.
      if (live.isActive) {
        live.cancel();
      }
      liveSessionRef.current = null;
      const liveValue = textInputRef.current?.getText() ?? valueRef.current;`,
        "send cancels live dictation",
      ],
      [
        `    }, [
      allowEmptySubmit,
      attachments,
      cwd,
      onSubmit,
      isAgentRunning,
      hasExternalContent,
      minimizeInputHeight,
      preserveHeightOnSubmit,
      updateLiveTextPresence,
      exitFullscreen,
    ]);`,
        `    }, [
      allowEmptySubmit,
      attachments,
      cwd,
      onSubmit,
      isAgentRunning,
      hasExternalContent,
      minimizeInputHeight,
      preserveHeightOnSubmit,
      updateLiveTextPresence,
      exitFullscreen,
      live.cancel,
      live.isActive,
    ]);`,
        "send deps include live state",
      ],
      [
        `    const handleQueueMessage = useCallback(
      () =>
        queueMessageImpl({
          value: textInputRef.current?.getText() ?? valueRef.current,
          attachments,
          cwd,
          onQueue,
          replaceText,
          onMinimizeHeight: minimizeInputHeight,
          exitFullscreen,
        }),
      [attachments, cwd, onQueue, replaceText, minimizeInputHeight, exitFullscreen],
    );`,
        `    const handleQueueMessage = useCallback(
      () => {
        // [paseo-ios15] live dictation: drop late results, queue what is in the box right now.
        if (live.isActive) {
          live.cancel();
        }
        liveSessionRef.current = null;
        queueMessageImpl({
          value: textInputRef.current?.getText() ?? valueRef.current,
          attachments,
          cwd,
          onQueue,
          replaceText,
          onMinimizeHeight: minimizeInputHeight,
          exitFullscreen,
        });
      },
      [
        attachments,
        cwd,
        onQueue,
        replaceText,
        minimizeInputHeight,
        exitFullscreen,
        live.cancel,
        live.isActive,
      ],
    );`,
        "queue cancels live dictation",
      ],
    ],
    "live dictation"
  );
}

// R23: iOS15 phone-side click feedback + motion (v2 + v2 supplement).
// All animated nodes are standalone Animated.Views with static RN styles; they never share a
// node with a Unistyles dynamic style.
function patchMotionFeedback() {
  const srcRoot = path.join(appDir, "src");
  const patchRoot = path.join(HYBRID_PATCHES_DIR, "motion");
  if (!fs.existsSync(patchRoot)) {
    throw new Error("[hybrid] Missing motion patch assets: " + patchRoot);
  }

  const motionFiles = ["haptics.ts", "press-scale.tsx", "trailing-action.tsx", "send-bubble.tsx"];
  const destRoot = path.join(srcRoot, "motion");
  fs.mkdirSync(destRoot, { recursive: true });
  let copied = 0;
  for (const rel of motionFiles) {
    const source = path.join(patchRoot, rel);
    if (!fs.existsSync(source)) throw new Error("[hybrid] Missing motion patch asset: " + source);
    const dest = path.join(destRoot, rel);
    const bytes = fs.readFileSync(source);
    if (fs.existsSync(dest) && Buffer.compare(fs.readFileSync(dest), bytes) === 0) continue;
    fs.writeFileSync(dest, bytes);
    copied++;
  }
  console.log(
    copied > 0
      ? `[hybrid] Copied motion feedback (${copied} file(s)) -> ${path.relative(repoDir, destRoot)}`
      : `[hybrid] Already applied motion feedback (${motionFiles.length} file(s)) -> ${path.relative(repoDir, destRoot)}`,
  );

  function enabled(name) {
    if (!MOTION_FEEDBACK[name]) {
      console.log(`[motion] ${name} disabled`);
      return false;
    }
    return true;
  }

  // A1: shared press-scale buttons.
  if (enabled("buttons")) {
    patchStrictFile(
      path.join(srcRoot, "components", "ui", "button.tsx"),
      "// [paseo-ios15] motion feedback: press scale",
      [
        [
          `import { StyleSheet, withUnistyles } from "react-native-unistyles";`,
          `import { StyleSheet, withUnistyles } from "react-native-unistyles";
// [paseo-ios15] motion feedback: press scale
import { PressScaleView, splitLayoutStyle, usePressScale } from "@/motion/press-scale";`,
          "motion import",
        ],
        [
          `  const isDisabled = disabled || loading;
`,
          `  const isDisabled = disabled || loading;
  // [paseo-ios15] motion feedback: press scale
  const press = usePressScale(0.96, true, isDisabled);
  const callerStyle = splitLayoutStyle(style);
`,
          "press scale hook",
        ],
        [
          `      pressed ? styles.pressed : null,
      isDisabled ? styles.disabled : null,
      style,
    ],
    [sizeStyle, isIconOnly, iconOnlyStyle, variantStyle, isDisabled, style],`,
          `      pressed ? styles.pressed : null,
      isDisabled ? styles.disabled : null,
      ...callerStyle.rest,
    ],
    [sizeStyle, isIconOnly, iconOnlyStyle, variantStyle, isDisabled, callerStyle],`,
          "caller layout moves to the outer animated layer",
        ],
        [
          `  return (
    <Pressable
      {...props}`,
          `  return (
    <PressScaleView style={[press.animatedStyle, callerStyle.layout]}>
      <Pressable
        {...props}`,
          "open animated wrapper",
        ],
        [
          `      onHoverOut={handleHoverOut}
      style={pressableStyle}`,
          `      onHoverOut={handleHoverOut}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      style={pressableStyle}`,
          "wire press handlers",
        ],
        [
          `    </Pressable>
  );
}`,
          `      </Pressable>
    </PressScaleView>
  );
}`,
          "close animated wrapper",
        ],
      ],
      "motion buttons: Button",
    );

    patchStrictFile(
      path.join(srcRoot, "components", "headers", "header-toggle-button.tsx"),
      "// [paseo-ios15] motion feedback: header toggle press scale",
      [
        [
          `import { StyleSheet } from "react-native-unistyles";`,
          `import { StyleSheet } from "react-native-unistyles";
// [paseo-ios15] motion feedback: header toggle press scale
import { PressScaleView, usePressScale } from "@/motion/press-scale";`,
          "motion import",
        ],
        [
          `  const combinedStyle = useIconButtonChromeStyle({
    size: "large",
    disabled: Boolean(disabled),
    style,
  });

  return (
    <Tooltip delayDuration={tooltipDelayDuration} enabledOnDesktop enabledOnMobile={false}>`,
          `  const combinedStyle = useIconButtonChromeStyle({
    size: "large",
    disabled: Boolean(disabled),
    style,
  });
  const press = usePressScale(0.96, true, Boolean(disabled));

  return (
    <PressScaleView style={press.animatedStyle}>
    <Tooltip delayDuration={tooltipDelayDuration} enabledOnDesktop enabledOnMobile={false}>`,
          "press scale hook and wrapper",
        ],
        [
          `        onPress={onPress}
        style={combinedStyle}`,
          `        onPress={onPress}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        style={combinedStyle}`,
          "wire press handlers",
        ],
        [
          `      </TooltipContent>
    </Tooltip>
  );
}`,
          `      </TooltipContent>
    </Tooltip>
    </PressScaleView>
  );
}`,
          "close animated wrapper",
        ],
      ],
      "motion buttons: HeaderToggleButton",
    );

    patchStrictFile(
      path.join(srcRoot, "components", "ui", "pane-content-toolbar.tsx"),
      "// [paseo-ios15] motion feedback: toolbar press scale",
      [
        [
          `import { StyleSheet } from "react-native-unistyles";`,
          `import { StyleSheet } from "react-native-unistyles";
// [paseo-ios15] motion feedback: toolbar press scale
import { PressScaleView, usePressScale } from "@/motion/press-scale";`,
          "motion import",
        ],
        [
          `  const tooltip = (
`,
          `  const press = usePressScale(0.96, true, Boolean(disabled));
  const tooltip = (
`,
          "press scale hook",
        ],
        [
          `  if (kind === "menu") {
    return (
      <Tooltip delayDuration={300} enabledOnDesktop enabledOnMobile={false}>
        <TooltipTrigger asChild triggerRefProp="triggerRef">`,
          `  if (kind === "menu") {
    return (
      <PressScaleView style={press.animatedStyle}>
      <Tooltip delayDuration={300} enabledOnDesktop enabledOnMobile={false}>
        <TooltipTrigger
          asChild
          triggerRefProp="triggerRef"
          onPressIn={press.onPressIn}
          onPressOut={press.onPressOut}
        >`,
          "menu branch wrapper and handlers",
        ],
        [
          `        {tooltip}
      </Tooltip>
    );
  }

  return (
    <Tooltip delayDuration={300} enabledOnDesktop enabledOnMobile={false}>
      <TooltipTrigger
        {...props}`,
          `        {tooltip}
      </Tooltip>
      </PressScaleView>
    );
  }

  return (
    <PressScaleView style={press.animatedStyle}>
    <Tooltip delayDuration={300} enabledOnDesktop enabledOnMobile={false}>
      <TooltipTrigger
        {...props}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}`,
          "action branch wrapper and handlers",
        ],
        [
          `      {tooltip}
    </Tooltip>
  );
}

export function paneContentToolbarIconSize`,
          `      {tooltip}
    </Tooltip>
    </PressScaleView>
  );
}

export function paneContentToolbarIconSize`,
          "close action branch wrapper",
        ],
      ],
      "motion buttons: ToolbarButton",
    );

    patchStrictFile(
      path.join(srcRoot, "components", "ui", "dropdown-trigger.tsx"),
      "// [paseo-ios15] motion feedback: dropdown press scale",
      [
        [
          `import { StyleSheet, withUnistyles } from "react-native-unistyles";`,
          `import { StyleSheet, withUnistyles } from "react-native-unistyles";
// [paseo-ios15] motion feedback: dropdown press scale
import { PressScaleView, usePressScale } from "@/motion/press-scale";`,
          "motion import",
        ],
        [
          `  const labelStyle = useMemo(() => [styles.label, size === "sm" && styles.labelSm], [size]);

  return (
    <DropdownMenuTrigger {...props} disabled={disabled} style={triggerStyle}>`,
          `  const labelStyle = useMemo(() => [styles.label, size === "sm" && styles.labelSm], [size]);
  const press = usePressScale(0.96, true, Boolean(disabled));

  return (
    <PressScaleView style={press.animatedStyle}>
    <DropdownMenuTrigger
      {...props}
      disabled={disabled}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      style={triggerStyle}>`,
          "press scale hook and wrapper",
        ],
        [
          `    </DropdownMenuTrigger>
  );
}`,
          `    </DropdownMenuTrigger>
    </PressScaleView>
  );
}`,
          "close animated wrapper",
        ],
      ],
      "motion buttons: DropdownTrigger",
    );
  }

  // R24: composer pills kept upstream layout — no outer scale wrapper (that broke the
  // absolutely positioned fullscreen icon). Only a JS-thread press-in haptic remains, and
  // the caller's onPressIn/onPressOut are chained, never overwritten.
  if (enabled("composerPills")) {
    patchStrictFile(
      path.join(srcRoot, "composer", "agent-controls", "control.tsx"),
      "// [paseo-ios15] motion feedback: agent control press scale",
      [
        [
          `import { StyleSheet } from "react-native-unistyles";`,
          `import { StyleSheet } from "react-native-unistyles";
// [paseo-ios15] motion feedback: agent control press scale
import { usePressScale } from "@/motion/press-scale";`,
          "motion import",
        ],
        [
          `    const { glyphs } = useComposerControlLayout();`,
          `    const { glyphs } = useComposerControlLayout();
    const press = usePressScale(0.96, true, Boolean(disabled));`,
          "press-in hook",
        ],
        [
          `    return (
      <ComboboxTrigger
        {...triggerProps}
        ref={ref}
        collapsable={false}
        disabled={disabled}
        onPress={onPress}
        style={triggerStyle}`,
          `    return (
      <ComboboxTrigger
        {...triggerProps}
        ref={ref}
        collapsable={false}
        disabled={disabled}
        onPress={onPress}
        onPressIn={(event) => {
          triggerProps.onPressIn?.(event);
          press.onPressIn();
        }}
        onPressOut={(event) => {
          triggerProps.onPressOut?.(event);
          press.onPressOut();
        }}
        style={triggerStyle}`,
          "chained press-in/out handlers",
        ],
      ],
      "motion composer: agent control pills",
    );
  }

  // A2 + v2 supplement: composer inputs, send and trailing action.
  if (enabled("composer")) {
    patchStrictFile(
      path.join(srcRoot, "composer", "input", "input.tsx"),
      "// [paseo-ios15] motion feedback: composer",
      [
        [
          `import { supportsTouchHaptics } from "@/constants/touch-timing";`,
          `import { supportsTouchHaptics } from "@/constants/touch-timing";
// [paseo-ios15] motion feedback: composer
import { lightHaptic } from "@/motion/haptics";
import { PressScaleView, usePressScale } from "@/motion/press-scale";
import { TrailingActionMotion } from "@/motion/trailing-action";`,
          "motion imports",
        ],
        [
          `  const isButtonDisabled = !isConnected || disabled;
  if (!visible) return null;
  return (
    <DropdownMenu compactMode="sheet">`,
          `  const isButtonDisabled = !isConnected || disabled;
  const press = usePressScale(0.9, true, isButtonDisabled);
  if (!visible) return null;
  return (
    <PressScaleView style={press.animatedStyle}>
    <DropdownMenu compactMode="sheet">`,
          "attach button press scale",
        ],
        [
          `          <DropdownMenuTrigger
            disabled={isButtonDisabled}
            accessibilityLabel={addAttachmentLabel}`,
          `          <DropdownMenuTrigger
            disabled={isButtonDisabled}
            onPressIn={press.onPressIn}
            onPressOut={press.onPressOut}
            accessibilityLabel={addAttachmentLabel}`,
          "attach button handlers",
        ],
        [
          `      </DropdownMenuContent>
    </DropdownMenu>
  );
}`,
          `      </DropdownMenuContent>
    </DropdownMenu>
    </PressScaleView>
  );
}`,
          "close attach button wrapper",
        ],
        [
          `  const shortcut = isRealtimeVoiceForCurrentAgent ? voiceMuteToggleKeys : dictationToggleKeys;
  if (!visible) return null;
  return (
    <Tooltip delayDuration={0} enabledOnDesktop enabledOnMobile={false}>
      <TooltipTrigger
        onPress={onVoicePress}
        disabled={!isDictationStartEnabled}`,
          `  const shortcut = isRealtimeVoiceForCurrentAgent ? voiceMuteToggleKeys : dictationToggleKeys;
  const press = usePressScale(0.9, true, !isDictationStartEnabled);
  if (!visible) return null;
  return (
    <PressScaleView style={press.animatedStyle}>
    <Tooltip delayDuration={0} enabledOnDesktop enabledOnMobile={false}>
      <TooltipTrigger
        onPress={onVoicePress}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        disabled={!isDictationStartEnabled}`,
          "mic press scale and wrapper",
        ],
        [
          `      </TooltipContent>
    </Tooltip>
  );
}

function SendButtonTooltip(`,
          `      </TooltipContent>
    </Tooltip>
    </PressScaleView>
  );
}

function SendButtonTooltip(`,
          "close mic wrapper",
        ],
        [
          `  if (!shouldShow) return null;
  return (
    <Tooltip delayDuration={0} enabledOnDesktop enabledOnMobile={false}>
      <TooltipTrigger
        onPress={canPressLoadingButton ? onSubmitLoadingPress : onDefaultSendAction}
        onLongPress={canPressLoadingButton ? undefined : onLongPressSend}
        disabled={isSendButtonDisabled}`,
          `  const press = usePressScale(0.9, false, isSendButtonDisabled);
  if (!shouldShow) return null;
  return (
    <PressScaleView style={press.animatedStyle}>
    <Tooltip delayDuration={0} enabledOnDesktop enabledOnMobile={false}>
      <TooltipTrigger
        onPress={canPressLoadingButton ? onSubmitLoadingPress : onDefaultSendAction}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        onLongPress={canPressLoadingButton ? undefined : onLongPressSend}
        disabled={isSendButtonDisabled}`,
          "send press scale and wrapper",
        ],
        [
          `      </TooltipContent>
    </Tooltip>
  );
}

type PrimaryActionKind`,
          `      </TooltipContent>
    </Tooltip>
    </PressScaleView>
  );
}

type PrimaryActionKind`,
          "close send wrapper",
        ],
        [
          `  ) {
    return;
  }
  ctx.exitFullscreen();`,
          `  ) {
    return;
  }
  // [paseo-ios15] motion feedback: one haptic only when a message actually goes out.
  lightHaptic();
  ctx.exitFullscreen();`,
          "send succeeds haptic",
        ],
        [
          `    const sendButton = useMemo(
      () => (
        <PrimaryAction`,
          `    const sendButton = useMemo(
      () => (
        <TrailingActionMotion kind={presentedActionKind}>
        <PrimaryAction`,
          "trailing switch fades in",
        ],
        [
          `          sendTooltipLabel={sendTooltipLabel}
        />
      ),
      [
        presentedActionKind,`,
          `          sendTooltipLabel={sendTooltipLabel}
        />
        </TrailingActionMotion>
      ),
      [
        presentedActionKind,`,
          "close trailing switch wrapper",
        ],
      ],
      "motion composer: input",
    );
  }

  // A3: sidebar row haptic on acknowledgment (confirmed switch), not on press-in.
  if (enabled("sidebarHaptic")) {
    patchStrictFile(
      path.join(appDir, "modules", "paseo-press-feedback", "src", "ui", "index.tsx"),
      "// [paseo-ios15] motion feedback: sidebar haptic",
      [
        [
          `import { acceptWorkspaceRowPress } from "../accept";`,
          `import { acceptWorkspaceRowPress } from "../accept";
// [paseo-ios15] motion feedback: sidebar haptic
import { selectionHaptic } from "@/motion/haptics";`,
          "motion import",
        ],
        [
          `      acknowledge: () => {
        void feedback.current?.acknowledge();
      },`,
          `      acknowledge: () => {
        void feedback.current?.acknowledge();
        selectionHaptic();
      },`,
          "selection haptic on acknowledge",
        ],
      ],
      "motion sidebar haptic",
    );
  }

  // A4: switch spring + selection haptic.
  if (enabled("switchSpring")) {
    patchStrictFile(
      path.join(srcRoot, "components", "ui", "switch.tsx"),
      "// [paseo-ios15] motion feedback: switch spring",
      [
        [
          `  useDerivedValue,
  withTiming,
} from "react-native-reanimated";`,
          `  useDerivedValue,
  withSpring,
} from "react-native-reanimated";`,
          "withSpring import",
        ],
        [
          `import { StyleSheet, withUnistyles } from "react-native-unistyles";`,
          `import { StyleSheet, withUnistyles } from "react-native-unistyles";
// [paseo-ios15] motion feedback: switch spring
import { selectionHaptic } from "@/motion/haptics";`,
          "motion import",
        ],
        [
          `const TIMING = { duration: 180, easing: Easing.inOut(Easing.ease) };
`,
          ``,
          "drop unused timing",
        ],
        [
          `  Easing,
  interpolateColor,`,
          `  interpolateColor,`,
          "drop unused Easing",
        ],
        [
          `  const progress = useDerivedValue(() => withTiming(value ? 1 : 0, TIMING));`,
          `  // [paseo-ios15] motion feedback: spring thumb, no overshoot.
  const progress = useDerivedValue(() =>
    withSpring(value ? 1 : 0, {
      damping: 20,
      stiffness: 320,
      mass: 0.6,
      overshootClamping: true,
    }),
  );`,
          "spring progress",
        ],
        [
          `      if (disabled || value === null) return;
      onValueChange?.(!value);`,
          `      if (disabled || value === null) return;
      selectionHaptic();
      onValueChange?.(!value);`,
          "selection haptic on toggle",
        ],
      ],
      "motion switch spring",
    );
  }

  // B1: only settings secondary screens push; root / host stacks stay as upstream.
  if (enabled("settingsSlide")) {
    patchStrictFile(
      path.join(srcRoot, "app", "_layout.tsx"),
      "// [paseo-ios15] motion feedback: settings slide",
      [
        [
          `const ROOT_STACK_SCREEN_OPTIONS = {`,
          `// [paseo-ios15] motion feedback: settings slide
const ROOT_STACK_SCREEN_OPTIONS = {`,
          "marker",
        ],
        [
          `        <Stack.Screen name="settings/[section]" />
        <Stack.Screen name="settings/hosts/index" />`,
          `        <Stack.Screen name="settings/[section]" options={{ animation: "slide_from_right" }} />
        <Stack.Screen name="settings/hosts/index" options={{ animation: "slide_from_right" }} />`,
          "settings second level",
        ],
        [
          `      <Stack.Screen name="settings/device-hosts/[serverId]" />
      <Stack.Screen name="settings/hosts/[serverId]/index" />
      <Stack.Screen name="settings/hosts/[serverId]/[hostSection]" />
      <Stack.Screen name="settings/hosts/[serverId]/plugins/[pluginId]/index" />
      <Stack.Screen name="settings/hosts/[serverId]/plugins/[pluginId]/[screenId]" />
      <Stack.Screen name="settings/hosts/[serverId]/plugin-directory/[owner]/[slug]" />
      <Stack.Screen name="settings/hosts/[serverId]/projects/index" />
      <Stack.Screen name="settings/hosts/[serverId]/projects/[projectId]" />
      <Stack.Screen name="settings/hosts/[serverId]/providers/[providerId]" />`,
          `      <Stack.Screen name="settings/device-hosts/[serverId]" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="settings/hosts/[serverId]/index" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="settings/hosts/[serverId]/[hostSection]" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="settings/hosts/[serverId]/plugins/[pluginId]/index" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="settings/hosts/[serverId]/plugins/[pluginId]/[screenId]" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="settings/hosts/[serverId]/plugin-directory/[owner]/[slug]" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="settings/hosts/[serverId]/projects/index" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="settings/hosts/[serverId]/projects/[projectId]" options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="settings/hosts/[serverId]/providers/[providerId]" options={{ animation: "slide_from_right" }} />`,
          "settings deeper levels",
        ],
      ],
      "motion settings slide",
    );
  }

  // B2: phone panel spring with strict rest thresholds and anchor snap-back.
  if (enabled("panelSpring")) {
    patchStrictFile(
      path.join(srcRoot, "mobile-panels", "provider.tsx"),
      "// [paseo-ios15] motion feedback: panel spring",
      [
        [
          `  useSharedValue,
  withTiming,
  type SharedValue,`,
          `  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,`,
          "withSpring import",
        ],
        [
          `const ANIMATION_EASING = Easing.bezier(0.25, 0.1, 0.25, 1);`,
          `const ANIMATION_EASING = Easing.bezier(0.25, 0.1, 0.25, 1);
// [paseo-ios15] motion feedback: panel spring
const PANEL_SPRING = {
  damping: 26,
  stiffness: 320,
  mass: 0.8,
  overshootClamping: true,
  restDisplacementThreshold: 0.001,
  restSpeedThreshold: 0.01,
};`,
          "panel spring config",
        ],
        [
          `interface FinishGestureInput {
  startedRevision: number;
  success: boolean;
  target: MobilePanelView;
}`,
          `interface FinishGestureInput {
  startedRevision: number;
  success: boolean;
  target: MobilePanelView;
  velocity?: number;
}`,
          "gesture velocity input",
        ],
        [
          `  const animateTransition = useCallback(
    (transition: MobilePanelTransition) => {`,
          `  const animateTransition = useCallback(
    (transition: MobilePanelTransition, velocity = 0) => {`,
          "velocity parameter",
        ],
        [
          `      const target = transition.animationTarget;
      position.value = withTiming(getMobilePanelAnchor(target), {
        duration: ANIMATION_DURATION,
        easing: ANIMATION_EASING,
      });`,
          `      const target = transition.animationTarget;
      const anchor = getMobilePanelAnchor(target);
      position.value = withSpring(
        anchor,
        { ...PANEL_SPRING, velocity },
        (finished) => {
          "worklet";
          // Strict threshold can settle a hair off the anchor; align exactly at the end.
          if (finished) position.value = anchor;
        },
      );`,
          "spring with completion snap",
        ],
        [
          `    ({ startedRevision, target, success }: FinishGestureInput): MobilePanelCommit | null => {`,
          `    ({ startedRevision, target, success, velocity }: FinishGestureInput): MobilePanelCommit | null => {`,
          "read velocity",
        ],
        [
          `      motionState.value = transition.state;
      animateTransition(transition);
      return transition.commit ?? null;`,
          `      motionState.value = transition.state;
      animateTransition(transition, velocity);
      return transition.commit ?? null;`,
          "pass velocity through",
        ],
      ],
      "motion panel spring",
    );

    patchStrictFile(
      path.join(srcRoot, "mobile-panels", "gestures.ts"),
      "// [paseo-ios15] motion feedback: panel gesture velocity",
      [
        [
          `function isCurrentSelection(startedRevision: number): boolean {`,
          `// [paseo-ios15] motion feedback: panel gesture velocity
const PANEL_GESTURE_VELOCITY_CLAMP = 8;
function panelGestureVelocity(velocityX: number, width: number): number {
  "worklet";
  const normalized = -velocityX / width;
  return Math.max(-PANEL_GESTURE_VELOCITY_CLAMP, Math.min(PANEL_GESTURE_VELOCITY_CLAMP, normalized));
}

function isCurrentSelection(startedRevision: number): boolean {`,
          "normalized velocity helper",
        ],
        [
          `            target: shouldOpen ? "agent-list" : "agent",
            success,
          });`,
          `            target: shouldOpen ? "agent-list" : "agent",
            success,
            velocity: panelGestureVelocity(event.velocityX, width),
          });`,
          "left open velocity",
        ],
        [
          `            target: shouldClose ? "agent" : "agent-list",
            success,
          });`,
          `            target: shouldClose ? "agent" : "agent-list",
            success,
            velocity: panelGestureVelocity(event.velocityX, width),
          });`,
          "left close velocity",
        ],
        [
          `            target: shouldOpen ? "file-explorer" : "agent",
            success,
          });`,
          `            target: shouldOpen ? "file-explorer" : "agent",
            success,
            velocity: panelGestureVelocity(event.velocityX, windowWidth),
          });`,
          "right open velocity",
        ],
        [
          `            target: shouldClose ? "agent" : "file-explorer",
            success,
          });`,
          `            target: shouldClose ? "agent" : "file-explorer",
            success,
            velocity: panelGestureVelocity(event.velocityX, windowWidth),
          });`,
          "right close velocity",
        ],
      ],
      "motion panel gesture velocity",
    );
  }

  // B3: one-shot float-in for the message just sent.
  if (enabled("sendBubble")) {
    patchStrictFile(
      path.join(srcRoot, "composer", "submission", "writer.ts"),
      "// [paseo-ios15] motion feedback: send bubble",
      [
        [
          `import { useSessionStore } from "@/stores/session-store";`,
          `import { useSessionStore } from "@/stores/session-store";
// [paseo-ios15] motion feedback: send bubble
import { queueSendBubble } from "@/motion/send-bubble";`,
          "motion import",
        ],
        [
          `function appendUntrackedSubmission(
  serverId: string,
  agentId: string,
  message: UserMessageItem,
  options?: { providerSwitch?: ProviderSwitchItem },
) {
  const session = useSessionStore.getState().sessions[serverId];
  if (!session) return;`,
          `function appendUntrackedSubmission(
  serverId: string,
  agentId: string,
  message: UserMessageItem,
  options?: { providerSwitch?: ProviderSwitchItem },
) {
  const session = useSessionStore.getState().sessions[serverId];
  if (!session) return;
  queueSendBubble(message.clientMessageId);`,
          "queue untracked submission",
        ],
        [
          `    begin: (agentId, message, options) =>
      useSessionStore.getState().beginAgentMessageSubmission(serverId, agentId, message, options),`,
          `    begin: (agentId, message, options) => {
      queueSendBubble(message.clientMessageId);
      return useSessionStore
        .getState()
        .beginAgentMessageSubmission(serverId, agentId, message, options);
    },`,
          "queue tracked submission",
        ],
      ],
      "motion send bubble writer",
    );

    patchStrictFile(
      path.join(srcRoot, "agent-stream", "view.tsx"),
      "// [paseo-ios15] motion feedback: send bubble",
      [
        [
          `import { useSessionStore } from "@/stores/session-store";`,
          `import { useSessionStore } from "@/stores/session-store";
// [paseo-ios15] motion feedback: send bubble
import { SendBubbleMotion } from "@/motion/send-bubble";`,
          "motion import",
        ],
        [
          `        return (
          <UserMessage
            itemId={item.id}`,
          `        return (
          <SendBubbleMotion clientMessageId={item.clientMessageId}>
          <UserMessage
            itemId={item.id}`,
          "open bubble wrapper",
          ],
          [
            `            isPending={
              item.clientMessageId !== undefined &&
              pendingClientMessageIds.has(item.clientMessageId)
            }
          />
        );`,
          `            isPending={
              item.clientMessageId !== undefined &&
              pendingClientMessageIds.has(item.clientMessageId)
            }
          />
          </SendBubbleMotion>
        );`,
          "close bubble wrapper",
        ],
      ],
      "motion send bubble view",
    );
  }

  // B4: popover easing and shorter sheet teardown.
  if (enabled("menuEasing")) {
    patchStrictFile(
      path.join(srcRoot, "components", "ui", "menu", "menu-overlay.tsx"),
      "// [paseo-ios15] motion feedback: menu easing",
      [
        [
          `import { Keyframe, runOnJS } from "react-native-reanimated";`,
          `import { Easing, Keyframe, runOnJS } from "react-native-reanimated";
// [paseo-ios15] motion feedback: menu easing`,
          "motion import",
        ],
        [
          `const contentEntering = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.97 }] },
  100: { opacity: 1, transform: [{ scale: 1 }] },
}).duration(CONTENT_ENTERING_DURATION_MS);`,
          `const contentEntering = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.97 }] },
  100: { opacity: 1, transform: [{ scale: 1 }], easing: Easing.out(Easing.cubic) },
}).duration(CONTENT_ENTERING_DURATION_MS);`,
          "native entering ease-out",
        ],
        [
          `      ?.animate(WEB_CONTENT_ENTERING_KEYFRAMES, CONTENT_ENTERING_DURATION_MS);`,
          `      ?.animate(WEB_CONTENT_ENTERING_KEYFRAMES, {
        duration: CONTENT_ENTERING_DURATION_MS,
        easing: "ease-out",
      });`,
          "web entering ease-out",
        ],
      ],
      "motion menu easing",
    );

    patchStrictFile(
      path.join(srcRoot, "components", "ui", "isolated-bottom-sheet-modal", "index.tsx"),
      "// [paseo-ios15] motion feedback: sheet easing",
      [
        [
          `import { runOnJS, useAnimatedReaction, useSharedValue } from "react-native-reanimated";`,
          `import { Easing, runOnJS, useAnimatedReaction, useSharedValue } from "react-native-reanimated";
// [paseo-ios15] motion feedback: sheet easing
const SHEET_ANIMATION_CONFIGS = {
  duration: 200,
  easing: Easing.out(Easing.cubic),
};`,
          "motion import and configs",
        ],
        [
          `      stackBehavior={presentation}
      backdropComponent={backdropOpacity === undefined ? undefined : renderBackdrop}`,
          `      stackBehavior={presentation}
      animationConfigs={bottomSheetProps.animationConfigs ?? SHEET_ANIMATION_CONFIGS}
      backdropComponent={backdropOpacity === undefined ? undefined : renderBackdrop}`,
          "sheet animation config",
        ],
      ],
      "motion sheet easing",
    );
  }
}

if (process.env.PASEO_UI_ONLY === "1") {
  patchSendButtonLightBlue();
  patchHideVoiceModeWhenDisabled();
  patchSkyRedesign();
  // R21: disabled, UI stays identical to R18
  patchInkRedesign();
  patchLiveDictation();
  patchMotionFeedback();
} else if (process.env.PASEO_UI_TAIL === "1") {
  patchAppConfig();
  patchCompactMobileUI();
} else if (stage === "pre-install") {
  patchPreInstallExpo54Hybrid();
} else if (stage === "pre-prebuild") {
  verifyNoStaleExpo56Plus();
  verifyHybridRuntimeDeps();
  patchExpoImageNativeSafety();
  patchPasteInputIOS();
  patchCustomAppIcons();
  patchCodeBlockCopyFeedback();
  patchSendButtonLightBlue();
  patchHideVoiceModeWhenDisabled();
  patchSkyRedesign();
  // R21: disabled, UI stays identical to R18
  patchInkRedesign();
  patchLiveDictation();
  patchMotionFeedback();
  patchAppConfig();
  patchCompactMobileUI();
  patchReactNativeMinIos();
} else if (stage === "post-prebuild") {
  patchReactNativeMinIos();
  patchPodsAndPodfile();
} else if (stage === "verify-bundle") {
  verifyJsBundleSingleReact(
    process.env.PASEO_JS_BUNDLE ||
      path.join(appDir, "ios", "DerivedData", "Build", "Products", "Release-iphoneos", "main.jsbundle")
  );
} else {
  console.error(`Unknown stage: ${stage}`);
  process.exit(1);
}
