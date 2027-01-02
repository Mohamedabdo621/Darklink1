const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('@expo/config-plugins');

/**
 * DARKLINK theme for the native photo editor
 * (@codebymanan/react-native-photo-editor, Android).
 *
 * The editor reads its colours from Android resources, and the app's own
 * resources win over the library's in the merge — so overriding these
 * four `pe_*` colours in the app's res/values/colors.xml re-skins the
 * editor to «ليل هادي»: purple primary/accent, near-black primary-dark,
 * and the sheet colour for the tool bars. Existing entries in the
 * generated colors.xml are preserved; only our four names are replaced
 * or inserted.
 */
const PHOTO_EDITOR_COLORS = {
  pe_colorPrimary: '#7C3AED',
  pe_colorPrimaryDark: '#0B0B12',
  pe_colorAccent: '#A855F7',
  pe_tool_bg: '#171423',
};

function withPhotoEditorTheme(config) {
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const valuesDir = path.join(
        cfg.modRequest.projectRoot,
        'android',
        'app',
        'src',
        'main',
        'res',
        'values',
      );
      const colorsPath = path.join(valuesDir, 'colors.xml');

      let xml = '<resources>\n</resources>\n';
      if (fs.existsSync(colorsPath)) {
        xml = fs.readFileSync(colorsPath, 'utf8');
      }
      if (!xml.includes('</resources>')) {
        xml = '<resources>\n</resources>\n';
      }

      for (const [name, value] of Object.entries(PHOTO_EDITOR_COLORS)) {
        const entry = `    <color name="${name}">${value}</color>`;
        const existing = new RegExp(
          `[ \\t]*<color name="${name}">[^<]*</color>`,
        );
        if (existing.test(xml)) {
          xml = xml.replace(existing, entry);
        } else {
          xml = xml.replace('</resources>', `${entry}\n</resources>`);
        }
      }

      fs.mkdirSync(valuesDir, { recursive: true });
      fs.writeFileSync(colorsPath, xml);
      return cfg;
    },
  ]);
}

module.exports = withPhotoEditorTheme;
