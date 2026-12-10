import { NextResponse } from 'next/server';

const users: Record<string, { id: string; name: string }> = {
  '1': { id: '1', name: 'Ada' },
  '2': { id: '2', name: 'Grace' },
};

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const user = users[id];
  if (!user) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  return NextResponse.json(user);
}
