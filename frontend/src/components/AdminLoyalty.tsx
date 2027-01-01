import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { loyaltyApi, type LoyaltySettings } from '../api/loyalty.api';
import { LoyaltyCard } from './LoyaltyCard';
import { ConfirmDialog } from './ConfirmDialog';
import { getApiErrorMessage } from '../lib/errors';
export function AdminLoyalty() {
  const qc = useQueryClient();
  const settings = useQuery({
    queryKey: ['loyalty', 'settings'],
    queryFn: () => loyaltyApi.settings().then((r) => r.data),
  });
  const [form, setForm] = useState<LoyaltySettings | null>(null);
  useEffect(() => {
    if (settings.data) setForm(settings.data);
  }, [settings.data]);
  const [input, setInput] = useState(''),
    [search, setSearch] = useState(''),
    [reason, setReason] = useState(''),
    [redeemId, setRedeemId] = useState<string | null>(null);
  const card = useQuery({
    queryKey: ['loyalty', 'admin', search],
    queryFn: () => loyaltyApi.search(search).then((r) => r.data),
    enabled: !!search,
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['loyalty'] });
    qc.invalidateQueries({ queryKey: ['appointments'] });
  };
  const failure = (e: unknown) => toast.error(getApiErrorMessage(e, 'No se pudo guardar el cambio'));
  const save = useMutation({
    mutationFn: loyaltyApi.updateSettings,
    onSuccess: () => {
      refresh();
      toast.success('Programa actualizado. La meta ya aplica a todas las tarjetas.');
    },
    onError: failure,
  });
  const add = useMutation({
    mutationFn: () => loyaltyApi.addStamp(search, reason),
    onSuccess: () => {
      setReason('');
      refresh();
      toast.success('Sello añadido y registrado');
    },
    onError: failure,
  });
  const redeem = useMutation({
    mutationFn: loyaltyApi.redeem,
    onSuccess: () => {
      setRedeemId(null);
      refresh();
      toast.success('Premio canjeado');
    },
    onError: failure,
  });
  return (
    <div className="admin-stack">
      <section className="panel p-5 sm:p-7">
        <h2 className="panel-title">Programa de fidelidad</h2>
        <p className="mt-2 text-sm">
          Al bajar la meta se generan inmediatamente los premios pendientes. Los premios ganados conservan su
          descripción original.
        </p>
        {settings.isLoading && <p role="status">Cargando configuración…</p>}
        {settings.isError && (
          <p role="alert">
            No se pudo cargar la configuración.{' '}
            <button onClick={() => settings.refetch()} className="underline">
              Reintentar
            </button>
          </p>
        )}
        {form && (
          <form
            className="mt-5 grid gap-4 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate(form);
            }}
          >
            <label className="field-label">
              Sellos necesarios
              <input
                className="input-field mt-2"
                type="number"
                min={2}
                max={20}
                required
                value={form.stampsRequired}
                onChange={(e) => setForm({ ...form, stampsRequired: Number(e.target.value) })}
              />
            </label>
            <label className="field-label">
              Premio
              <input
                className="input-field mt-2"
                minLength={3}
                maxLength={200}
                required
                value={form.rewardDescription}
                onChange={(e) => setForm({ ...form, rewardDescription: e.target.value })}
              />
            </label>
            <label className="field-label">
              Vigencia del premio (días; vacío = sin vencimiento)
              <input
                className="input-field mt-2"
                type="number"
                min={7}
                max={365}
                value={form.rewardValidityDays ?? ''}
                onChange={(e) =>
                  setForm({ ...form, rewardValidityDays: e.target.value ? Number(e.target.value) : null })
                }
              />
            </label>
            <label className="flex items-center gap-3">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
              />
              Programa activo
            </label>
            <div>
              <button className="btn-primary" disabled={save.isPending}>
                {save.isPending ? 'Guardando…' : 'Guardar programa'}
              </button>
            </div>
          </form>
        )}
      </section>
      <section className="panel p-5 sm:p-7">
        <h2 className="panel-title">Buscar tarjeta</h2>
        <form
          className="mt-4 flex flex-wrap gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setSearch(input.trim());
          }}
        >
          <label className="grow field-label">
            Email o ID de cuenta
            <input
              className="input-field mt-2"
              required
              minLength={3}
              maxLength={254}
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
          </label>
          <button className="btn-secondary self-end">Buscar</button>
        </form>
        <p className="mt-3 text-sm text-[var(--muted)]">
          Un email de invitado sigue separado de una cuenta sin verificar.
        </p>
      </section>
      {card.isFetching && <p role="status">Buscando tarjeta…</p>}
      {card.isError && <p role="alert">{getApiErrorMessage(card.error, 'No se pudo buscar la tarjeta')}</p>}
      {card.data && (
        <>
          <div>
            <h2 className="break-all text-xl">{card.data.email}</h2>
            {card.data.unverifiedAccountId && (
              <button
                className="btn-secondary mt-3"
                onClick={() => setSearch(card.data?.unverifiedAccountId ?? '')}
              >
                Ver sellos de la cuenta sin verificar por separado
              </button>
            )}
            <p className="text-sm">
              {card.data.userId
                ? 'Tarjeta vinculada a cuenta'
                : 'Invitado · pendiente de vinculación verificada'}
            </p>
          </div>
          <LoyaltyCard card={card.data} onRedeem={setRedeemId} pending={redeem.isPending} />
          <form
            className="panel p-5 sm:p-7"
            onSubmit={(e) => {
              e.preventDefault();
              add.mutate();
            }}
          >
            <label className="field-label">
              Motivo del sello manual
              <input
                className="input-field my-3"
                required
                minLength={3}
                maxLength={200}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <button className="btn-primary" disabled={add.isPending}>
              {add.isPending ? 'Añadiendo…' : 'Añadir un sello'}
            </button>
            <p className="mt-3 text-sm">
              Se registra quién lo añadió y el motivo. Si alcanza la meta, genera el premio.
            </p>
          </form>
          <section className="panel p-5 sm:p-7">
            <h3 className="panel-title">Historial de ajustes</h3>
            {!card.data.adjustments.length ? (
              <p className="mt-3">Sin ajustes manuales.</p>
            ) : (
              <ul>
                {card.data.adjustments.map((a) => (
                  <li key={a.id} className="border-b border-[var(--line)] py-3">
                    {a.delta > 0 ? '+' : ''}
                    {a.delta} · {a.reason} · {new Date(a.createdAt).toLocaleDateString('es-CL')}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
      {redeemId && (
        <ConfirmDialog
          open
          title="Canjear premio"
          message="Confirma que entregaste el premio. Solo se puede canjear una vez."
          confirmLabel="Confirmar canje"
          onConfirm={() => redeem.mutate(redeemId)}
          onCancel={() => setRedeemId(null)}
          loading={redeem.isPending}
        />
      )}
    </div>
  );
}
