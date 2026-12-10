package main

import "net/http"

func (s *service) health(w http.ResponseWriter, _ *http.Request) {
	health := map[string]any{"version": applicationVersion, "catalogReady": s.ready.Load()}
	if current := s.catalog.Load(); current != nil {
		health["catalogVersion"] = current.Version
	}
	writeJSON(w, health)
}

