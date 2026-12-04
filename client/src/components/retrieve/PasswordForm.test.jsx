// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PasswordForm from './PasswordForm.jsx';

describe('PasswordForm', () => {
  afterEach(cleanup);
  it('submits the entered password and exposes visibility toggle', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((event) => event.preventDefault());
    const onPasswordChange = vi.fn();
    const onToggleVisibility = vi.fn();
    const { rerender } = render(<PasswordForm password="" onPasswordChange={onPasswordChange} showPassword={false} onToggleVisibility={onToggleVisibility} onSubmit={onSubmit} error="" loading={false} />);

    const input = screen.getByLabelText('SHARE PASSWORD');
    expect(input.getAttribute('type')).toBe('password');
    await user.type(input, 'secret passphrase');
    expect(onPasswordChange).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(onToggleVisibility).toHaveBeenCalledOnce();
    rerender(<PasswordForm password="secret passphrase" onPasswordChange={onPasswordChange} showPassword onToggleVisibility={onToggleVisibility} onSubmit={onSubmit} error="" loading={false} />);
    expect(screen.getByLabelText('SHARE PASSWORD').getAttribute('type')).toBe('text');
    fireEvent.submit(screen.getByRole('button', { name: /unlock share/i }).closest('form'));
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it('announces errors and disables submission while verifying', () => {
    render(<PasswordForm password="bad" onPasswordChange={() => {}} showPassword={false} onToggleVisibility={() => {}} onSubmit={(event) => event.preventDefault()} error="The password is incorrect." loading />);
    expect(screen.getByRole('alert').textContent).toContain('The password is incorrect.');
    expect(screen.getByRole('button', { name: /verifying/i }).disabled).toBe(true);
  });
});
