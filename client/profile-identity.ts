// A Paseo agent profile carries an icon key and an identity color name. These are the values Paseo 0.22.0 shows for them.
const identity = {
  light:{violet:"#6d49b5", sky:"#3d6985", emerald:"#3e6e5d", orange:"#845838", pink:"#974168",
    indigo:"#5251c2", teal:"#3e6d6c", red:"#9c4243", amber:"#716239", blue:"#39649e"},
  dark:{violet:"#a392d5", sky:"#6aa6ce", emerald:"#6cae96", orange:"#cc8f64", pink:"#d87da3",
    indigo:"#9299d5", teal:"#6cacab", red:"#d88381", amber:"#b29d64", blue:"#7ba1d5"},
} as const;
type IdentityColor = keyof typeof identity.light;
export const agentColors=(Object.keys(identity.light) as IdentityColor[]).filter(name=>name!=="blue");

/** The text color of a profile's identity color, or undefined for none or an unknown name. */
export function identityColor(name: string | undefined, dark: boolean): string | undefined {
  return name && Object.hasOwn(identity.light, name) ? identity[dark ? "dark" : "light"][name as IdentityColor] : undefined;
}

// Paseo's profile icon keys and the Lucide icons they draw.
const icons: Record<string, string> = {
  code:"Code", terminal:"Terminal", bug:"Bug", wrench:"Wrench", hammer:"Hammer", flask:"FlaskConical", testTube:"TestTube",
  microscope:"Microscope", search:"Search", eye:"Eye", palette:"Palette", feather:"Feather", pencil:"Pencil", fileText:"FileText",
  book:"Book", rocket:"Rocket", package:"Package", boxes:"Boxes", server:"Server", database:"Database", cpu:"Cpu", cloud:"Cloud",
  globe:"Globe", gitBranch:"GitBranch", layers:"Layers", compass:"Compass", brain:"Brain", sparkles:"Sparkles", shield:"Shield",
};

/** The Lucide icon for a profile's icon key. Unknown keys draw a bot, as in Paseo. */
export function profileIcon(key: string | undefined): string {
  return key && Object.hasOwn(icons, key) ? icons[key] : "Bot";
}
