import React from 'react';
import { Route, Routes } from 'react-router-dom';
import HomePage from './pages/Home.jsx';
import CreateShare from './pages/CreateShare.jsx';
import RetrievePage from './pages/RetrieveShare.jsx';
import DeleteSharePage from './pages/DeleteSharePage.jsx';
import NotFoundPage from './pages/NotFound.jsx';

export default function App() {
  return <Routes><Route path="/" element={<HomePage />} /><Route path="/create" element={<CreateShare />} /><Route path="/retrieve" element={<RetrievePage />} /><Route path="/delete" element={<DeleteSharePage />} /><Route path="*" element={<NotFoundPage />} /></Routes>;
}
