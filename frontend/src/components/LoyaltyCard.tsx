import { useId, useState, type CSSProperties } from 'react';
import { useQuery } from '@tanstack/react-query';
import { loyaltyApi, type LoyaltyCardData } from '../api/loyalty.api';
import { api } from '../lib/axios';
import { useAuthStore } from '../store/auth.store';
import './LoyaltyCard.css';
const STATUS = { AVAILABLE: 'Disponible', RESERVED: 'Reservado', REDEEMED: 'Canjeado', EXPIRED: 'Vencido' };
const EMBLEMS = { dragon: 'Dragón', scissors: 'Tijeras', monogram: 'Monograma DS' } as const;
type Emblem = keyof typeof EMBLEMS;
const EMBLEM_STORAGE = 'dragonstudio:loyalty-emblem';
function readEmblem(): Emblem {
  try {
    const value = localStorage.getItem(EMBLEM_STORAGE);
    if (value && Object.prototype.hasOwnProperty.call(EMBLEMS, value)) return value as Emblem;
  } catch {
    /* Storage may be unavailable; the card still works. */
  }
  return 'dragon';
}
function StampEmblem({ emblem }: { emblem: Emblem }) {
  if (emblem === 'dragon') return <span className="loyalty-dragon" />;
  if (emblem === 'monogram') return <span className="loyalty-monogram">DS</span>;
  return (
    <svg
      className="loyalty-scissors"
      viewBox="0 0 48 48"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="13" cy="34" r="6" />
      <circle cx="35" cy="34" r="6" />
      <path d="M17 29 35 9M31 29 13 9M20 24l8-1" />
    </svg>
  );
}
function CardCorners() {
  return (
    <>
      {[0, 1, 2, 3].map((corner) => (
        <svg
          key={corner}
          className={`loyalty-corner loyalty-corner-${corner}`}
          viewBox="0 0 64 64"
          fill="none"
          aria-hidden="true"
        >
          <path d="M2 62V12H62M12 62V2H62M2 29C20 29 29 20 29 2" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      ))}
    </>
  );
}
export function LoyaltyCard({
  card,
  onRedeem,
  pending = false,
}: {
  card: LoyaltyCardData;
  onRedeem?: (id: string) => void;
  pending?: boolean;
}) {
  const [emblem, setEmblem] = useState<Emblem>(readEmblem);
  const selectId = useId();
  const columns =
    card.stampsRequired <= 5
      ? card.stampsRequired
      : card.stampsRequired <= 8
        ? Math.ceil(card.stampsRequired / 2)
        : 5;
  const chooseEmblem = (value: Emblem) => {
    setEmblem(value);
    try {
      localStorage.setItem(EMBLEM_STORAGE, value);
    } catch {
      /* Optional visual preference only. */
    }
  };
  return (
    <section className="loyalty-wallet" aria-label="Tarjeta de fidelidad">
      <div className="loyalty-pass" style={{ '--stamp-columns': columns } as CSSProperties}>
        <CardCorners />
        <header className="loyalty-pass-header">
          <div className="loyalty-wordmark">
            <h2>
              Dragon<span>Studio</span>
            </h2>
            <p>Tarjeta de fidelidad</p>
          </div>
          <span className="loyalty-dragon loyalty-brand-dragon" aria-hidden="true" />
        </header>
        <ol
          className="loyalty-stamps"
          aria-label={`${card.freeStamps} sellos acumulados de ${card.stampsRequired}`}
        >
          {Array.from({ length: card.stampsRequired }, (_, i) => (
            <li
              key={i}
              className={`loyalty-stamp${i < card.freeStamps ? ' is-stamped' : ''}`}
              aria-label={`Sello ${i + 1}: ${i < card.freeStamps ? 'completo' : 'pendiente'}`}
            >
              <span className="loyalty-perforation" aria-hidden="true" />
              <span className="loyalty-stamp-number" aria-hidden="true">
                {i + 1}
              </span>
              {i < card.freeStamps && (
                <span className="loyalty-imprint" aria-hidden="true">
                  <StampEmblem emblem={emblem} />
                </span>
              )}
            </li>
          ))}
        </ol>
        <footer className="loyalty-pass-footer">
          <p>{card.rewardDescription}</p>
          <strong aria-live="polite" aria-atomic="true">
            {card.freeStamps} / {card.stampsRequired} sellos
          </strong>
        </footer>
      </div>
      <div className="loyalty-personalize">
        <label htmlFor={selectId}>Emblema del sello</label>
        <select
          id={selectId}
          className="input-field"
          value={emblem}
          onChange={(e) => chooseEmblem(e.target.value as Emblem)}
        >
          {Object.entries(EMBLEMS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <span>Se guarda en este dispositivo.</span>
      </div>
      {!card.isActive && (
        <p className="mt-2 text-sm">
          El programa está pausado. Conservas tu progreso y puedes canjear tus premios disponibles.
        </p>
      )}
      <p className="loyalty-explanation">
        Las citas completadas de servicios que suman para fidelidad añaden un sello. Los premios ya ganados se
        conservan aunque cambie la meta.
      </p>
      <h3 className="mt-6 text-lg font-bold">Premios</h3>
      {card.rewards.length === 0 ? (
        <p className="mt-2 text-sm">Aún no tienes premios. Cada visita elegible te acerca al siguiente.</p>
      ) : (
        <ul className="mt-2 divide-y divide-[var(--line)]">
          {card.rewards.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
              <div className="min-w-0 max-w-full break-words">
                <strong>{r.description}</strong>
                <p className="mt-1 text-sm text-[var(--muted)]">
                  {STATUS[r.status]} ·{' '}
                  {r.expiresAt
                    ? `Vence el ${new Date(r.expiresAt).toLocaleDateString('es-CL')}`
                    : 'Sin vencimiento'}
                </p>
              </div>
              {onRedeem && r.status === 'AVAILABLE' && (
                <button className="btn-secondary" disabled={pending} onClick={() => onRedeem(r.id)}>
                  Canjear premio
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
export function MyLoyaltyCard() {
  const userId = useAuthStore((state) => state.user?.id);
  const query = useQuery({
    queryKey: ['loyalty', 'mine', userId],
    enabled: !!userId,
    queryFn: () => loyaltyApi.mine().then((r) => r.data),
    staleTime: 0,
  });
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);
  if (query.isLoading)
    return (
      <p role="status" className="panel mb-6 p-5">
        Cargando tu tarjeta…
      </p>
    );
  if (query.isError)
    return (
      <div role="alert" className="panel mb-6 p-5">
        No pudimos cargar tu tarjeta.{' '}
        <button className="underline" onClick={() => query.refetch()}>
          Reintentar
        </button>
      </div>
    );
  if (!query.data) return null;
  const verify = async () => {
    setSending(true);
    try {
      await api.post('/auth/resend-verification', { email: query.data.email });
      setNotice('Solicitamos el enlace de verificación. Revisa tu correo.');
    } catch {
      setNotice('No pudimos solicitar el enlace. Inténtalo nuevamente.');
    } finally {
      setSending(false);
    }
  };
  return (
    <div className="mb-6">
      <LoyaltyCard card={query.data} />
      {query.data.needsEmailVerification && (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
          <p>Verifica tu correo para vincular los sellos y premios de reservas anteriores como invitado.</p>
          <button className="btn-secondary" disabled={sending} onClick={verify}>
            Enviar enlace de verificación
          </button>
          <p role="status">{notice}</p>
        </div>
      )}
    </div>
  );
}
