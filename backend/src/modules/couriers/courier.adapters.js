import { randomBytes } from 'node:crypto';
import { AppError } from '../../shared/errors.js';

export const COURIER_PROVIDERS = Object.freeze({
  pathao: {
    code: 'pathao',
    name: 'Pathao Courier',
    credentialFields: ['clientId', 'clientSecret', 'username', 'password', 'storeId'],
    defaultCharge: '80.00',
  },
  steadfast: {
    code: 'steadfast',
    name: 'Steadfast Courier',
    credentialFields: ['apiKey', 'secretKey'],
    defaultCharge: '70.00',
  },
  redx: {
    code: 'redx',
    name: 'RedX',
    credentialFields: ['apiToken'],
    defaultCharge: '75.00',
  },
  manual: {
    code: 'manual',
    name: 'Manual / Own Rider',
    credentialFields: [],
    defaultCharge: '60.00',
  },
  simulation: {
    code: 'simulation',
    name: 'Demo Simulation Courier',
    credentialFields: [],
    defaultCharge: '80.00',
  },
});

const DHAKA_AREAS =
  /dhaka|mirpur|dhanmondi|uttara|gulshan|banani|mohammadpur|motijheel|bashundhara/i;

/**
 * Estimates delivery charge based on delivery area and provider defaults.
 */
export function estimateDeliveryCharge(provider, deliveryArea, defaultCharge = 80) {
  const base = Number(defaultCharge || COURIER_PROVIDERS[provider]?.defaultCharge || 80);
  if (!deliveryArea) return base.toFixed(2);
  const insideDhaka = DHAKA_AREAS.test(deliveryArea);
  return (insideDhaka ? base : base + 50).toFixed(2);
}

/**
 * Creates a consignment through the selected adapter.
 * Never creates real shipments when mode !== 'live' or in test environments.
 */
export async function dispatchConsignment({ account, order, manualTrackingCode }) {
  const prefix = account.provider.toUpperCase().slice(0, 3);
  const suffix = randomBytes(4).toString('hex').toUpperCase();

  if (account.mode === 'manual' || account.provider === 'manual') {
    const tracking = manualTrackingCode || `MAN-${order.order_number}-${suffix.slice(0, 4)}`;
    return {
      isSimulation: false,
      consignmentId: tracking,
      trackingCode: tracking,
      status: 'created',
      note: 'Manual courier consignment recorded by staff.',
    };
  }

  if (account.mode === 'simulation' || account.provider === 'simulation') {
    const tracking = `SIM-${prefix}-${suffix}`;
    return {
      isSimulation: true,
      consignmentId: `SIMCON-${suffix}`,
      trackingCode: tracking,
      status: 'pickup_requested',
      note: `Simulated ${COURIER_PROVIDERS[account.provider]?.name ?? account.provider} consignment (no real shipment created).`,
    };
  }

  // Live provider mode requires verified credentials; fail safely if unconfigured.
  if (!account.credentials_ciphertext) {
    throw new AppError(
      400,
      'COURIER_CREDENTIALS_MISSING',
      `Configure ${COURIER_PROVIDERS[account.provider]?.name ?? account.provider} credentials before live booking, or switch to Simulation / Manual mode.`,
    );
  }

  throw new AppError(
    503,
    'COURIER_LIVE_UNVERIFIED',
    `Live ${COURIER_PROVIDERS[account.provider]?.name} API dispatch requires verified merchant sandbox approval. Switch account mode to Simulation or Manual to continue.`,
  );
}
