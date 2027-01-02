import { supabase } from '../supabase';

// إشعار الستوري اختياري لكل شخص: لا انتشار لكل المتابعين،
// والخادم يفرض سقفًا ومنع تكرار (هجرة 20270102083000).
export async function getStoryNotify(authorId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('get_story_notify', {
    p_author: authorId,
  });
  if (error) return false;
  return data === true;
}

export async function setStoryNotify(
  authorId: string,
  on: boolean,
): Promise<boolean | null> {
  const { data, error } = await supabase.rpc('set_story_notify', {
    p_author: authorId,
    p_on: on,
  });
  if (error) return null;
  return data === true;
}
