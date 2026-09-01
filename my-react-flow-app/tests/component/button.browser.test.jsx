import { useState } from 'react';
import { expect, test } from 'vitest';
import { render } from 'vitest-browser-react';

import { Button } from '@/components/ui/button';

function CounterButton() {
  const [count, setCount] = useState(0);
  return <Button onClick={() => setCount((value) => value + 1)}>Count {count}</Button>;
}

test('the production button handles a real browser click', async () => {
  const screen = await render(<CounterButton />);

  await screen.getByRole('button', { name: 'Count 0' }).click();

  await expect.element(screen.getByRole('button', { name: 'Count 1' })).toBeVisible();
});
