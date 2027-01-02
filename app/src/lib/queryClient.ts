// DARKLINK — TanStack Query بكاش محافظ يحمي السيرفر:
// البيانات تفضل «طازجة» دقيقة فإعادة فتح الشاشة/الورقة ما تعملش
// طلب جديد، ومفيش إعادة جلب عند التركيز أو رجوع النت، وإعادة
// المحاولة مرة واحدة بس — صفر ضغط إضافي على Supabase.
import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 5 * 60_000,
      retry: 1,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
    },
    mutations: {
      retry: 0,
    },
  },
});
