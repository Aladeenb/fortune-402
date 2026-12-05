// Read by server pages and by the wallet code alike, so it lives outside the client module.

/** WalletConnect needs a project id from cloud.reown.com. Without one the site offers only the other ways to pay. */
export const WALLETCONNECT_PROJECT_ID = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID?.trim() || null;
