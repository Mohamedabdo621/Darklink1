import React, { useEffect, useRef } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';

// فيديو افتتاحي قصير (ثانيتان، صامت) يشتغل مرة واحدة عند فتح التطبيق
// من البرد — فيديو حقيقي من Google Flow (سلسلة نيون بنفسجي + DARKLINK).
// بيختفي لوحده لما يخلص، أو بعد 2200ms كحد أقصى، أو بلمسة فورًا،
// ولو الفيديو فشل يتحمّل بيختفي فورًا بدل ما يعلّق على شاشة سودا.
export default function SplashIntro({ onDone }: { onDone: () => void }) {
  const doneRef = useRef(false);
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  });

  const player = useVideoPlayer(require('../../assets/splash-intro.mp4'), (p) => {
    p.loop = false;
    p.muted = true;
    p.play();
  });

  useEffect(() => {
    const finish = () => {
      if (doneRef.current) return;
      doneRef.current = true;
      onDoneRef.current();
    };
    const endSub = player.addListener('playToEnd', finish);
    const errSub = player.addListener('statusChange', ({ status }) => {
      if (status === 'error') finish();
    });
    // احتياطي: الفيديو ثانيتان — لو حدث النهاية موصلش لأي سبب،
    // نختفي بعد 2200ms بدل ما نعلّق.
    const t = setTimeout(finish, 2200);
    return () => {
      endSub.remove();
      errSub.remove();
      clearTimeout(t);
    };
  }, [player]);

  return (
    <Pressable onPress={() => {
      if (doneRef.current) return;
      doneRef.current = true;
      onDoneRef.current();
    }} style={styles.root}>
      <VideoView
        player={player}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFill,
    backgroundColor: '#030014',
    zIndex: 50,
  },
});
