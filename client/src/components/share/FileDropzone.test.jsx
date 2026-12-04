// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import FileDropzone from './FileDropzone.jsx';

describe('FileDropzone', () => {
  afterEach(cleanup);
  it('forwards selected files and clears the input so a file can be selected again', async () => {
    const user = userEvent.setup();
    const onFiles = vi.fn();
    render(<FileDropzone accept=".pdf" isDragging={false} onDragChange={() => {}} onFiles={onFiles} />);
    const input = document.querySelector('input[type="file"]');
    const file = new File(['document'], 'notes.pdf', { type: 'application/pdf' });
    await user.upload(input, file);
    expect(Array.from(onFiles.mock.lastCall[0])).toEqual([file]);
    expect(input.value).toBe('');
  });

  it('tracks drag state and forwards dropped files', () => {
    const onDragChange = vi.fn();
    const onFiles = vi.fn();
    const { container } = render(<FileDropzone accept=".pdf" isDragging onDragChange={onDragChange} onFiles={onFiles} />);
    const dropzone = container.querySelector('.drop-zone');
    expect(dropzone.classList.contains('is-dragging')).toBe(true);
    fireEvent.dragOver(dropzone);
    fireEvent.dragLeave(dropzone);
    const file = new File(['document'], 'notes.pdf', { type: 'application/pdf' });
    fireEvent.drop(dropzone, { dataTransfer: { files: [file] } });
    expect(onDragChange.mock.calls).toEqual([[true], [false], [false]]);
    expect(onFiles).toHaveBeenCalledWith([file]);
    expect(screen.getAllByText(/drop files here or/i)).toHaveLength(1);
  });
});
