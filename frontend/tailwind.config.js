/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Inter", "system-ui", "sans-serif"],
      },
      colors: {
        trinity: {
          yellow: "#FFBD59",
          green: "#41C185",
          blue: "#458EE2",
          navy: "#2c3e50",
          ink: "#333333",
          muted: "#666666",
          faint: "#999999",
          paper: "#F5F5F5",
          wash: "#FFF2DF",
        },
      },
      boxShadow: {
        card: "0 16px 40px rgba(44, 62, 80, 0.08)",
      },
    },
  },
  plugins: [],
};
