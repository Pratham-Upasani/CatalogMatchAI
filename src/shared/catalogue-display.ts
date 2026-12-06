export const maxPurchaseQuantity = 100_000;

export const plans = {
  free: { name: 'Free', price: 0, products: 50, dailyTurns: 100, dailyTokens: 160_000 },
  starter: { name: 'Starter', price: 500, products: 250, dailyTurns: 250, dailyTokens: 400_000 },
  growth: { name: 'Growth', price: 1000, products: 1000, dailyTurns: 500, dailyTokens: 800_000 },
  scale: { name: 'Scale', price: 2000, products: 20_000, dailyTurns: 1500, dailyTokens: 2_400_000 },
} as const;

export const formatPrice = (paise: number) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
    minimumFractionDigits: paise % 100 ? 2 : 0,
  }).format(paise / 100);
