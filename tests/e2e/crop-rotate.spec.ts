import path from 'node:path';
import { expect, test } from '@playwright/test';

const fixture = path.resolve(process.cwd(), 'public/film-overlays/aperture-mask-derived.png');

test('crop editor angle adjustment, keyboard navigation, number input, and reset', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();

  await page.locator('input[type="file"]').setInputFiles(fixture);
  await page.getByRole('button', { name: /冲洗待更新照片/ }).click();
  await expect(page.getByRole('img', { name: '已出片' })).toBeVisible({ timeout: 30_000 });

  await page.getByRole('button', { name: /查看 aperture-mask-derived\.png/ }).click();
  const originalMode = page.getByRole('button', { name: '原图' });
  await originalMode.click();

  const cropTrigger = page.getByRole('button', { name: '调整构图' });
  await cropTrigger.click();

  const cropViewport = page.locator('[data-crop-viewport]');
  const cropImage = cropViewport.locator('img');
  await expect(cropViewport).toBeVisible();

  // R5 / CA6: No control in CropEditor should be named "拉直"
  const cropControls = page.locator('[data-crop-controls]');
  await expect(cropControls.getByRole('slider', { name: /拉直/ })).toHaveCount(0);
  await expect(cropControls.getByRole('button', { name: /拉直/ })).toHaveCount(0);

  // 1. Angle slider inspection
  const angleSlider = page.getByRole('slider', { name: '角度' });
  await expect(angleSlider).toBeVisible();
  await expect(angleSlider).toHaveAttribute('min', '-45');
  await expect(angleSlider).toHaveAttribute('max', '45');
  await expect(angleSlider).toHaveAttribute('step', '0.01');
  await expect(angleSlider).toHaveAttribute('aria-valuetext', '0.00 度');

  // 2. Angle number input
  const angleInput = page.getByRole('spinbutton', { name: '角度数值' });
  await expect(angleInput).toBeVisible();
  await expect(angleInput).toHaveValue('0.00');

  // 3. Test keyboard PageUp (+5°) and PageDown (-5°)
  await angleSlider.focus();
  await angleSlider.press('PageUp');
  await expect(angleSlider).toHaveAttribute('aria-valuetext', '5.00 度');
  await expect(angleInput).toHaveValue('5.00');

  await angleSlider.press('PageDown');
  await expect(angleSlider).toHaveAttribute('aria-valuetext', '0.00 度');
  await expect(angleInput).toHaveValue('0.00');

  // 4. Test Shift+ArrowRight (+1°) and Shift+ArrowLeft (-1°)
  await angleSlider.press('Shift+ArrowRight');
  await expect(angleSlider).toHaveAttribute('aria-valuetext', '1.00 度');
  await expect(angleInput).toHaveValue('1.00');

  await angleSlider.press('Shift+ArrowLeft');
  await expect(angleSlider).toHaveAttribute('aria-valuetext', '0.00 度');
  await expect(angleInput).toHaveValue('0.00');

  // 5. Test number input sequential typing (pressSequentially '15' without truncation)
  await angleInput.focus();
  await angleInput.fill('');
  await angleInput.pressSequentially('15');
  await angleInput.blur();
  await expect(angleSlider).toHaveAttribute('aria-valuetext', '15.00 度');
  await expect(angleInput).toHaveValue('15.00');

  // Matrix transform should be applied to preview image
  const styleAt15 = await cropImage.getAttribute('style');
  expect(styleAt15).toContain('matrix(');

  // Effective zoom should reflect auto-fill enlargement (should be > 100%)
  const outputText = await page.locator('output.font-mono').innerText();
  const zoomPercent = parseInt(outputText.replace('%', ''), 10);
  expect(zoomPercent).toBeGreaterThan(100);

  // Confirm only ONE percentage readout exists inside CropEditor
  const cropEditor = page.locator('[data-crop-editor]');
  await expect(cropEditor.getByText(/^[0-9]+%$/)).toHaveCount(1);

  // Test auto straighten button
  const autoButton = cropEditor.getByRole('button', { name: '自动' });
  await expect(autoButton).toBeVisible();
  await autoButton.click();
  const cropStatus = cropEditor.locator('[role="status"]');
  await expect(cropStatus).not.toHaveText('');

  // 6. Test quarter-turn preservation on reset
  const rotateButton = page.getByRole('button', { name: '顺时针旋转 90 度' });
  await rotateButton.click();

  const resetButton = page.getByRole('button', { name: '重置位置与角度' });
  await resetButton.click();

  await expect(angleSlider).toHaveAttribute('aria-valuetext', '0.00 度');
  await expect(angleInput).toHaveValue('0.00');
  // Zoom should be back to 100%
  await expect(page.locator('output.font-mono')).toHaveText('100%');

  // 7. Test 390px responsive layout
  await page.setViewportSize({ width: 390, height: 844 });
  const cropStage = page.locator('[data-crop-stage]');
  await expect.poll(async () => (await cropStage.boundingBox())?.height ?? 0).toBeGreaterThan(180);
  await expect.poll(async () => (await cropViewport.boundingBox())?.width ?? 0).toBeGreaterThan(200);
  await expect.poll(async () => {
    const [viewport, controls] = await Promise.all([
      cropViewport.boundingBox(),
      page.locator('[data-crop-controls]').boundingBox(),
    ]);
    return viewport && controls ? controls.y - (viewport.y + viewport.height) : -Infinity;
  }).toBeGreaterThanOrEqual(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(await page.evaluate(() => window.innerWidth));

  // 8. Commit and verify completion
  await page.getByRole('button', { name: '完成' }).click();
  await expect(cropViewport).toBeHidden();
  await expect(cropTrigger).toBeFocused();
});
