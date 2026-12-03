import fs from "node:fs";
import path from "node:path";

/**
 * Patches Paseo v0.12.0 (Expo 54 / RN 0.81.5) to target iOS 15.0 for TrollStore unsigned IPA builds.
 *
 * Usage:
 *   node patch-v0120-ios15.mjs pre-prebuild <paseo-repo-dir> [ios-target]
 *   node patch-v0120-ios15.mjs post-prebuild <paseo-repo-dir> [ios-target]
 */

const [, , stage, repoDirArg, targetVersion = "15.0"] = process.argv;

if (!stage || !repoDirArg) {
  console.error("Usage: node patch-v0120-ios15.mjs <pre-prebuild|post-prebuild> <repoDir> [15.0]");
  process.exit(1);
}

const repoDir = path.resolve(repoDirArg);
const appDir = path.join(repoDir, "packages", "app");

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

  fs.writeFileSync(configPath, src, "utf8");
  console.log(`[patch] Updated ${configPath} (ATS enabled; deployment target will be lowered post-prebuild)`);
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
        if (!src.includes("min_ios_version_supported") && !src.includes("15.1")) continue;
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
        if (src.includes("15.1") && src.includes("ios")) {
          const updated = src.replace(/(:ios\s*=>\s*['"])15\.1(['"])/g, `$1${targetVersion}$2`);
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
            const next = line.replace(/(['"])(15\.[1-9]|16\.[0-9])\1/g, `$1${targetVersion}$1`);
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
}

function patchPodsAndPodfile() {
  const iosDir = path.join(appDir, "ios");
  const podfilePath = path.join(iosDir, "Podfile");
  const propsPath = path.join(iosDir, "Podfile.properties.json");

  if (fs.existsSync(propsPath)) {
    const props = JSON.parse(fs.readFileSync(propsPath, "utf8"));
    props["ios.deploymentTarget"] = targetVersion;
    fs.writeFileSync(propsPath, JSON.stringify(props, null, 2) + "\n", "utf8");
    console.log(`[patch] Updated Podfile.properties.json -> ios.deploymentTarget=${targetVersion}`);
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

    // Force top-level platform :ios to targetVersion
    podfile = podfile.replace(
      /platform\s+:ios,\s*podfile_properties\['ios\.deploymentTarget'\]\s*\|\|\s*['"][0-9.]+['"]/,
      `platform :ios, '${targetVersion}'`
    );
    podfile = podfile.replace(
      /platform\s+:ios,\s*min_ios_version_supported/,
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

if (stage === "pre-prebuild") {
  patchAppConfig();
  patchReactNativeMinIos();
} else if (stage === "post-prebuild") {
  patchReactNativeMinIos();
  patchPodsAndPodfile();
} else {
  console.error(`Unknown stage: ${stage}`);
  process.exit(1);
}
