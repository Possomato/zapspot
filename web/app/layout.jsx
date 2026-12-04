export const metadata = {
  title: { default: "ZapSpot — WhatsApp dentro da HubSpot", template: "%s · ZapSpot" },
  description: "Atenda pelo WhatsApp direto dos registros da HubSpot com o ZapSpot.",
  icons: { icon: "/site/zapspot-icon.svg" },
};

export default function Layout({ children }) {
  return (
    <html lang="pt-BR">
      <head><link rel="stylesheet" href="/site/styles.css" /></head>
      <body>{children}</body>
    </html>
  );
}
