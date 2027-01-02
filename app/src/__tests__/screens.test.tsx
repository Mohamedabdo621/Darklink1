/// <reference types="jest" />
// اختبارات شاشات DARKLINK — للمطور فقط، لا تصل للمستخدم.
import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { Text } from 'react-native';

import { EmptyState } from '../components/EmptyState';
import { Logo, NeonButton, Screen } from '../components/ui';

jest.mock('../lib/supabase', () => ({ supabase: {} }));
jest.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ profile: null }) }));


describe('شاشات DARKLINK', () => {
  it('الشاشة تعرض العنوان والمحتوى', async () => {
    await render(
      <Screen title="الإعدادات">
        <Text>محتوى الشاشة</Text>
      </Screen>,
    );
    expect(screen.getByText('الإعدادات')).toBeTruthy();
    expect(screen.getByText('محتوى الشاشة')).toBeTruthy();
  });

  it('حالة الفراغ تعرض نصها', async () => {
    await render(<EmptyState text="لا توجد محادثات بعد" />);
    expect(screen.getByText('لا توجد محادثات بعد')).toBeTruthy();
  });

  it('الشعار يظهر باسم DARKLINK', async () => {
    await render(<Logo />);
    expect(screen.getByText(/DARK/)).toBeTruthy();
  });

  it('الزر يستجيب لضغطة واحدة', async () => {
    const onPress = jest.fn();
    await render(<NeonButton title="ابدأ" onPress={onPress} testID="start" />);
    fireEvent.press(screen.getByTestId('start'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('الزر المعطّل لا يستجيب', async () => {
    const onPress = jest.fn();
    await render(<NeonButton title="ابدأ" onPress={onPress} disabled testID="start" />);
    fireEvent.press(screen.getByTestId('start'));
    expect(onPress).not.toHaveBeenCalled();
  });

  it('زر التحميل لا يرسل ضغطة', async () => {
    const onPress = jest.fn();
    await render(<NeonButton title="ابدأ" onPress={onPress} loading testID="start" />);
    fireEvent.press(screen.getByTestId('start'));
    expect(onPress).not.toHaveBeenCalled();
  });
});
