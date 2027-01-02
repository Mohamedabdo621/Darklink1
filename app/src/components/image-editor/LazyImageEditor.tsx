// DARKLINK — محرر الصور بيتحمّل كسولًا عند أول استخدام بس،
// فكود المحرر الأصلي ما يثقّلش فتح شاشات النشر/الستوري/الكاميرا.
import React, { Suspense } from 'react';
import type { ImageEditorProps } from './ImageEditor';

const Heavy = React.lazy(() =>
  import('./ImageEditor').then((m) => ({ default: m.ImageEditor })),
);

export function LazyImageEditor(props: ImageEditorProps) {
  return (
    <Suspense fallback={null}>
      <Heavy {...props} />
    </Suspense>
  );
}
