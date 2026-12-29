import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/orbitron";
import "@fontsource-variable/space-grotesk";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "booster_landing_sim | Autonomous Reentry & Hoverslam Cockpit",
  description:
    "MuJoCo 6-DOF reusable orbital booster reentry, plasma aerothermodynamics, multi-scale pad vision, G-FOLD convex guidance, and Reinforcement Learning cockpit.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-black font-sans text-neon antialiased">
        {children}
      </body>
    </html>
  );
}
