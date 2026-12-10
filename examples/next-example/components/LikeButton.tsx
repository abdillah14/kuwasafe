'use client';

import { useState } from 'react';

export function LikeButton({ initialLikes = 0 }: { initialLikes?: number }) {
  const [likes, setLikes] = useState(initialLikes);
  return (
    <button type="button" onClick={() => setLikes((value) => value + 1)}>
      Like ({likes})
    </button>
  );
}
