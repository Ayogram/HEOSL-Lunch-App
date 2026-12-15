import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "HEOSL Smart Lunch Portal — Weekly Office Meal Booking",
  description:
    "Heritage Energy Operational Services Limited (HEOSL) weekly office lunch portal across Ikookomi, 1303 Gourmet, Sweet Brown Kitchen, and Arc Kitchen.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased selection:bg-heosl-200 selection:text-heosl-950">
        {children}
      </body>
    </html>
  );
}
