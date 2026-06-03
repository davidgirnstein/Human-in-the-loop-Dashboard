/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      // "Filigrane Eleganz, innere Stärke" – kühl, präzise, dunkel-fähig
      colors: {
        ink: {
          50:  "#f7f7f8",
          100: "#eeeef1",
          200: "#d9d9df",
          300: "#b7b7c2",
          400: "#8d8d9c",
          500: "#6b6b7b",
          600: "#545462",
          700: "#42424d",
          800: "#2a2a31",
          900: "#1a1a1f",
          950: "#101014",
        },
        accent: {
          DEFAULT: "#0ea5e9",
          600: "#0284c7",
        },
        success: "#16a34a",
        warn: "#d97706",
        danger: "#dc2626",
      },
      fontFamily: {
        sans: [
          "Inter",
          "ui-sans-serif",
          "system-ui",
          "-apple-system",
          "Segoe UI",
          "sans-serif",
        ],
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      boxShadow: {
        subtle: "0 1px 2px rgba(0,0,0,.04), 0 2px 6px rgba(0,0,0,.04)",
      },
    },
  },
  plugins: [],
};
