import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Orbitron Variable"', "ui-monospace", "monospace"],
        mono: ['"Orbitron Variable"', "ui-monospace", "monospace"],
      },
      colors: {
        neon: {
          DEFAULT: "#1F51FF", // Neon Blue — RGB(31, 81, 255) | HSL(227, 100%, 56%)
          bright: "#4D73FF",
        },
        sapphire: {
          DEFAULT: "#0F52BA", // Sapphire Blue — RGB(15, 82, 186) | HSL(216, 85%, 39%)
          deep: "#061A40",
        },
        cockpit: {
          bg: "#000000",
          panel: "#040814",
          surface: "#071126",
          border: "rgba(15, 82, 186, 0.42)",
          accent: "#1F51FF",
          secondary: "#0F52BA",
          gold: "#fde047",
          safe: "#1F51FF",
          warn: "#f59e0b",
          danger: "#ef4444",
        },
      },
    },
  },
  plugins: [],
};

export default config;
