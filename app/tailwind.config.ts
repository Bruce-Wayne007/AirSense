import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: {
          950: "#0D0D0D", // page background
          900: "#121212",
          850: "#161616",
          800: "#1A1A1A", // cards
          750: "#202020",
          700: "#262626",
          600: "#333333",
          500: "#4A4A4A",
        },
        red: {
          50: "#FFF1F0",
          100: "#FFD9D6",
          200: "#FFB3AD",
          300: "#FF837A",
          400: "#FF4D40",
          500: "#E10600", // primary accent
          600: "#C00500",
          700: "#960400",
          800: "#6B0300",
          900: "#3F0200",
        },
      },
      fontFamily: {
        sans: ["var(--font-inter)", "system-ui", "sans-serif"],
        display: ["var(--font-poppins)", "var(--font-inter)", "system-ui", "sans-serif"],
      },
      boxShadow: {
        card: "0 1px 0 rgba(255,255,255,0.04) inset, 0 12px 40px -18px rgba(0,0,0,0.9)",
        glow: "0 0 0 1px rgba(225,6,0,0.35), 0 18px 60px -30px rgba(225,6,0,0.9)",
      },
      borderRadius: { xl2: "1.25rem" },
      keyframes: {
        "fade-up": {
          "0%": { opacity: "0", transform: "translateY(8px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        pulseSoft: {
          "0%,100%": { opacity: "0.55" },
          "50%": { opacity: "1" },
        },
      },
      animation: {
        "fade-up": "fade-up .5s cubic-bezier(.16,1,.3,1) both",
        "pulse-soft": "pulseSoft 2.4s ease-in-out infinite",
      },
    },
  },
  plugins: [],
};

export default config;
