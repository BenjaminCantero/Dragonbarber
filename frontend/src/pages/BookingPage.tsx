import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { loyaltyApi } from '../api/loyalty.api';
import { useAuthStore } from '../store/auth.store';
import { useSearchParams, useNavigate, Link } from 'react-router-dom';
import { useBarber } from '../hooks/useBarbers';
import { useCreateAppointment } from '../hooks/useAppointments';
import { formatPrice } from '../lib/format';
import { SHOP_TIMEZONE, shopTime } from '../lib/agenda';

function formatDatetime(iso: string): string {
  return new Date(iso).toLocaleString('es-ES', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: SHOP_TIMEZONE,
  });
}

export function BookingPage() {
  const user = useAuthStore((s) => s.user);
  const [params] = useSearchParams();
  const navigate = useNavigate();

  const barberId = params.get('barberId') ?? '';
  const serviceId = params.get('serviceId') ?? '';
  const startAt = params.get('startAt') ?? '';

  const isValidUuid = (v: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
  const paramsValid =
    isValidUuid(barberId) &&
    /^[a-zA-Z0-9_-]{1,100}$/.test(serviceId) &&
    !!startAt &&
    !isNaN(Date.parse(startAt));

  const { data: barber, isLoading } = useBarber(barberId);
  const createAppointment = useCreateAppointment();
  const [notes, setNotes] = useState('');
  const [name, setName] = useState(user?.name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [phone, setPhone] = useState('');
  const [booked, setBooked] = useState(false);
  const bookingName = user?.role === 'CLIENT' ? user.name : name;
  const bookingEmail = user?.role === 'CLIENT' ? user.email : email;
  const [useReward, setUseReward] = useState(false);
  const loyalty = useQuery({
    queryKey: ['loyalty', 'mine', user?.id],
    queryFn: () => loyaltyApi.mine().then((r) => r.data),
    enabled: user?.role === 'CLIENT',
  });

  const service = barber?.services.find((s) => s.service.id === serviceId)?.service;
  const availableRewards = (loyalty.data?.rewards ?? []).filter(
    (r) => r.status === 'AVAILABLE' && (!r.expiresAt || Date.parse(r.expiresAt) > Date.now()),
  );
  const cutReward = availableRewards
    .filter((r) => r.description === 'Corte gratis')
    .sort(
      (a, b) =>
        (a.expiresAt ? Date.parse(a.expiresAt) : Infinity) -
        (b.expiresAt ? Date.parse(b.expiresAt) : Infinity),
    )[0];
  const selectedReward =
    user?.role === 'CLIENT' && service?.countsForLoyalty && useReward ? cutReward : undefined;

  const endAt =
    service && startAt
      ? new Date(new Date(startAt).getTime() + service.durationMin * 60_000).toISOString()
      : null;

  const errorMessage = (() => {
    const raw = createAppointment.error as { response?: { data?: { message?: string } } } | null;
    return raw?.response?.data?.message ?? 'Error al crear la reserva. El slot puede estar ocupado.';
  })();

  const handleConfirm = (event: React.FormEvent) => {
    event.preventDefault();
    createAppointment.mutate(
      {
        barberId,
        serviceId,
        startAt,
        notes: notes || undefined,
        name: bookingName.trim(),
        email: bookingEmail.trim(),
        phone: phone.trim() || undefined,
        useLoyaltyRewardId: selectedReward?.id,
      },
      { onSuccess: () => setBooked(true) },
    );
  };

  if (booked)
    return (
      <div className="app-shell flex items-center justify-center px-4">
        <main className="surface max-w-xl space-y-5 p-8" aria-live="polite">
          <h1 className="text-3xl font-black">Reserva confirmada</h1>
          <p>Tu hora del {formatDatetime(startAt)} quedó confirmada.</p>
          <p>
            Enviaremos los avisos y un recordatorio a <strong>{bookingEmail}</strong>. Revisa también tu
            carpeta de spam.
          </p>
          {user?.role === 'CLIENT' && (
            <Link to="/dashboard/client" className="underline">
              Ver mis citas y premios
            </Link>
          )}
          <p className="text-sm text-slate-600">
            Para cancelar o cambiar tu hora, contacta directamente a la barbería
            {barber?.user.phone ? ` al ${barber.user.phone}` : ''}.
          </p>
          <Link to="/barbers" className="btn-primary">
            Volver a los barberos
          </Link>
        </main>
      </div>
    );

  if (!paramsValid) {
    return (
      <div className="app-shell flex items-center justify-center">
        <div className="text-center">
          <p className="mb-4 text-slate-500">Datos de reserva incompletos.</p>
          <Link to="/barbers" className="font-bold text-brand-700 hover:underline">
            Volver al catálogo
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <nav className="app-nav flex items-center gap-4">
        <button
          onClick={() => navigate(-1)}
          className="text-sm font-bold text-slate-500 hover:text-slate-900"
        >
          ← Volver
        </button>
        <span className="text-slate-300">/</span>
        <span className="font-bold text-slate-700">Confirmar reserva</span>
      </nav>

      <main className="mx-auto max-w-xl px-4 py-12">
        <form onSubmit={handleConfirm} className="surface space-y-6 p-6 sm:p-8">
          <div>
            <h1 className="mt-2 text-3xl font-black text-slate-950">Confirma tu cita</h1>
            <p className="mt-2 text-slate-600">
              {user?.role === 'CLIENT' ? 'La reserva quedará en tu cuenta.' : 'Reserva sin cuenta.'} Usaremos
              tu correo para los avisos de esta cita y su recordatorio.
            </p>
          </div>

          {isLoading && <p className="text-slate-400">Cargando detalles...</p>}
          {!isLoading && (!barber || !service) && (
            <p role="alert">
              No se pudo cargar el servicio.{' '}
              <Link to="/barbers" className="underline">
                Elige otro horario
              </Link>
              .
            </p>
          )}

          {barber && service && (
            <>
              {/* Resumen */}
              <div className="space-y-4">
                <div className="flex items-center gap-4 rounded-lg bg-slate-50 p-4">
                  <div className="team-initials !h-12 !w-12 !text-base" aria-hidden="true">
                    {barber.user.name
                      .split(' ')
                      .map((n) => n[0])
                      .join('')
                      .slice(0, 2)}
                  </div>
                  <div>
                    <p className="font-black text-slate-900">{barber.user.name}</p>
                    <p className="text-sm text-slate-500">Barbero</p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="rounded-lg bg-slate-50 p-4">
                    <p className="mb-1 text-xs font-bold uppercase tracking-[0.12em] text-slate-400">
                      Servicio
                    </p>
                    <p className="font-black text-slate-800">{service.name}</p>
                    <p className="text-sm text-slate-500">{service.durationMin} min</p>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-4">
                    <p className="mb-1 text-xs font-bold uppercase tracking-[0.12em] text-slate-400">
                      Precio
                    </p>
                    <p className="text-2xl font-black text-brand-700" aria-live="polite">
                      {selectedReward ? (
                        <>
                          <del className="text-sm font-normal">{formatPrice(service.price)}</del> Gratis
                        </>
                      ) : (
                        formatPrice(service.price)
                      )}
                    </p>
                  </div>
                </div>

                <div className="rounded-lg border border-brand-200 bg-brand-50 p-4">
                  <p className="mb-1 text-xs font-bold uppercase tracking-[0.12em] text-brand-600">
                    Fecha y hora
                  </p>
                  <p className="font-black capitalize text-brand-900">{formatDatetime(startAt)}</p>
                  {endAt && <p className="text-sm font-medium text-brand-700">Finaliza: {shopTime(endAt)}</p>}
                </div>
              </div>

              {user?.role === 'CLIENT' && (
                <div className="space-y-2">
                  {loyalty.isPending && <p role="status">Buscando tus premios…</p>}
                  {loyalty.isError && (
                    <p role="alert">
                      No se pudieron consultar tus premios.{' '}
                      <button type="button" className="underline" onClick={() => loyalty.refetch()}>
                        Reintentar
                      </button>
                      . Puedes reservar al precio indicado.
                    </p>
                  )}
                  {cutReward && service.countsForLoyalty && (
                    <>
                      <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-current p-4">
                        <input
                          type="checkbox"
                          checked={useReward}
                          onChange={(e) => setUseReward(e.target.checked)}
                          aria-describedby="booking-reward-help"
                          className="mt-1 h-5 w-5 shrink-0 accent-current"
                        />
                        <span className="font-bold">Usar mi corte gratis</span>
                      </label>
                      <p id="booking-reward-help" className="text-sm text-slate-600">
                        Se reservará tu premio para esta cita y se canjeará al completarla. Si cancelas, se
                        libera mientras siga vigente.
                        {cutReward.expiresAt
                          ? ` Vence el ${new Date(cutReward.expiresAt).toLocaleDateString('es-CL', { timeZone: SHOP_TIMEZONE })}.`
                          : ''}
                      </p>
                    </>
                  )}
                  {cutReward && !service.countsForLoyalty && (
                    <p className="text-sm text-slate-600">Tu corte gratis no aplica a este servicio.</p>
                  )}
                  {availableRewards.some((r) => r.description !== 'Corte gratis') && (
                    <p className="text-sm text-slate-600">
                      Para canjear tus otros premios, contacta a la administración de Dragon Studio.
                    </p>
                  )}
                </div>
              )}

              {/* Notas opcionales */}
              <div className="space-y-4">
                <div>
                  <label htmlFor="booking-name" className="mb-2 block font-bold">
                    Nombre
                  </label>
                  <input
                    id="booking-name"
                    readOnly={user?.role === 'CLIENT'}
                    autoComplete="name"
                    required
                    minLength={2}
                    maxLength={100}
                    value={bookingName}
                    onChange={(e) => setName(e.target.value)}
                    className="input-field"
                  />
                </div>
                <div>
                  <label htmlFor="booking-email" className="mb-2 block font-bold">
                    Correo electrónico
                  </label>
                  <input
                    id="booking-email"
                    readOnly={user?.role === 'CLIENT'}
                    type="email"
                    autoComplete="email"
                    required
                    maxLength={254}
                    value={bookingEmail}
                    onChange={(e) => setEmail(e.target.value)}
                    className="input-field"
                  />
                  <p className="mt-1 text-sm text-slate-600">
                    Comprueba que esté correcto para recibir el recordatorio.
                  </p>
                </div>
                <div>
                  <label htmlFor="booking-phone" className="mb-2 block font-bold">
                    Teléfono (opcional)
                  </label>
                  <input
                    id="booking-phone"
                    type="tel"
                    autoComplete="tel"
                    maxLength={30}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="input-field"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="booking-notes" className="mb-2 block text-sm font-bold text-slate-700">
                  Notas para el barbero (opcional)
                </label>
                <textarea
                  id="booking-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={3}
                  maxLength={300}
                  placeholder="Ej: Quiero el mismo corte de siempre, estilo degradado..."
                  className="input-field resize-none"
                />
                <p className="mt-1 text-right text-xs text-slate-400">{notes.length}/300</p>
              </div>

              {createAppointment.isError && (
                <p className="rounded-lg bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
                  {errorMessage}
                </p>
              )}

              <button
                type="submit"
                disabled={createAppointment.isPending}
                className="btn-primary w-full text-base"
              >
                {createAppointment.isPending ? 'Reservando...' : 'Confirmar reserva'}
              </button>

              <p className="text-center text-xs text-slate-400">
                La cita queda confirmada al instante. Para cambios o cancelaciones, contacta a la barbería.
              </p>
            </>
          )}
        </form>
      </main>
    </div>
  );
}
