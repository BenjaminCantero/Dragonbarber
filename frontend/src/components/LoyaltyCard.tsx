import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { loyaltyApi, type LoyaltyCardData } from '../api/loyalty.api';
import { api } from '../lib/axios';
import { useAuthStore } from '../store/auth.store';
const STATUS = { AVAILABLE: 'Disponible', RESERVED: 'Reservado', REDEEMED: 'Canjeado', EXPIRED: 'Vencido' };
export function LoyaltyCard({
  card,
  onRedeem,
  pending = false,
}: {
  card: LoyaltyCardData;
  onRedeem?: (id: string) => void;
  pending?: boolean;
}) {
  return (
    <section className="panel p-5 sm:p-7" aria-label="Tarjeta de fidelidad">
      <div className="flex flex-wrap justify-between gap-3">
        <h2 className="panel-title">Tu próxima recompensa</h2>
        <strong>
          {card.freeStamps} / {card.stampsRequired} sellos
        </strong>
      </div>
      <p className="mt-3 break-words">{card.rewardDescription}</p>
      {!card.isActive && (
        <p className="mt-2 text-sm">
          El programa está pausado. Conservas tu progreso y puedes canjear tus premios disponibles.
        </p>
      )}
      <ol
        className="my-5 flex flex-wrap gap-2"
        aria-label={`${card.freeStamps} sellos acumulados de ${card.stampsRequired}`}
      >
        {Array.from({ length: card.stampsRequired }, (_, i) => (
          <li
            key={i}
            aria-label={`Sello ${i + 1}: ${i < card.freeStamps ? 'completo' : 'pendiente'}`}
            className={`flex h-10 w-10 items-center justify-center rounded-lg border ${i < card.freeStamps ? 'bg-[var(--ink)] text-[var(--on-ink)]' : 'border-[var(--line-2)] text-[var(--muted)]'}`}
          >
            {i + 1}
          </li>
        ))}
      </ol>
      <p className="text-sm text-[var(--muted)]">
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
