import { Wordmark } from "../wordmark";

export default function LegalLayout({ children }) {
  return (
    <>
      <header className="top shell">
        <Wordmark />
        <a className="text-link" href="/">Voltar ao ZapSpot</a>
      </header>
      <main className="shell flow-page">{children}</main>
    </>
  );
}
