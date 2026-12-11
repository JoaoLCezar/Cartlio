import Image from "next/image";
import Link from "next/link";
import heroPhoto from "./homepage-photo.webp";

export const dynamic = "force-dynamic";

export default function HomePage() {
  return (
    <main className="homepage">
      <div className="homepage-inner">
        <header className="homepage-header">
          <Link href="/" className="brand-wordmark" aria-label="Quadrics, início">quadrics<span>.</span></Link>
          <Link href="/login" className="homepage-signin">Entrar <span aria-hidden="true">↗</span></Link>
        </header>

        <section className="homepage-hero">
          <div className="homepage-copy">
            <p className="eyebrow">Galerias para fotógrafos</p>
            <h1 className="homepage-title">Cada ensaio, <em>uma história</em> para guardar.</h1>
            <p className="homepage-description">
              Organize seus ensaios e entregue suas fotos em galerias privadas que seus clientes podem abrir, explorar e baixar pelo celular.
            </p>
            <div className="homepage-actions">
              <Link href="/cadastro" className="button">Criar minha conta <span aria-hidden="true">↗</span></Link>
              <a href="#como-funciona" className="homepage-more">Como funciona <span aria-hidden="true">↓</span></a>
            </div>
          </div>

          <figure className="hero-art">
            <Image src={heroPhoto} alt="Casal caminhando de mãos dadas em um campo ao fim da tarde" fill preload unoptimized sizes="(max-width: 800px) 100vw, 50vw" />
            <figcaption className="hero-caption"><span>Galeria de exemplo</span><strong>Um dia para guardar</strong></figcaption>
          </figure>
        </section>

        <section id="como-funciona" className="homepage-proof" aria-label="Como funciona o Quadrics">
          <article>
            <h2>Organize seus ensaios</h2>
            <p>Reúna clientes, trabalhos e fotos no mesmo lugar.</p>
          </article>
          <article>
            <h2>Compartilhe em um link</h2>
            <p>Seus clientes abrem a galeria pelo celular, sem precisar criar conta.</p>
          </article>
          <article>
            <h2>Entregue do seu jeito</h2>
            <p>Receba a seleção do cliente ou libere todas as fotos para download.</p>
          </article>
        </section>

        <footer className="homepage-footer">
          <span>© {new Date().getFullYear()} Quadrics</span>
        </footer>
      </div>
    </main>
  );
}
