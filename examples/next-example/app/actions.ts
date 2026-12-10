'use server';

export async function subscribe(formData: FormData): Promise<{ ok: boolean; message: string }> {
  const email = String(formData.get('email') ?? '');
  if (!email.includes('@')) {
    return { ok: false, message: 'Invalid email' };
  }
  return { ok: true, message: `Subscribed ${email}` };
}
