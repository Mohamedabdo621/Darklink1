-- مطالبة ذرّية بمفتاح ما قبل جلسة أحادي الاستخدام: مرسلان
-- متزامنان ما ياخدوش نفس المفتاح أبدًا (حذف مع إرجاع في خطوة واحدة).
create or replace function public.claim_signal_prekey(
  p_user_id uuid,
  p_device_id int,
  p_type text
)
returns table (key_id int, public_key text, signature text)
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return;
  end if;
  return query
  delete from public.signal_prekeys
  where user_id = p_user_id
    and device_id = p_device_id
    and type = p_type
    and key_id = (
      select min(key_id) from public.signal_prekeys
      where user_id = p_user_id and device_id = p_device_id and type = p_type
    )
  returning signal_prekeys.key_id, signal_prekeys.public_key, signal_prekeys.signature;
end;
$$;

revoke all on function public.claim_signal_prekey(uuid, int, text) from public, anon;
grant execute on function public.claim_signal_prekey(uuid, int, text) to authenticated;

notify pgrst, 'reload schema';
