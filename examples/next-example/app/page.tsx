import { LikeButton } from '../components/LikeButton';
import { formatPrice } from '../lib/format';

export default function Home() {
  return (
    <main>
      <h1>Shop</h1>
      <p>{formatPrice(1999, 'USD')}</p>
      <LikeButton initialLikes={3} />
    </main>
  );
}
