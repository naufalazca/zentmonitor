package poller

import (
	"context"

	"zentmonitor/models"
)

// Collector turns one target into a batch of metrics. A returned error marks
// the whole target poll as failed; the engine logs it and moves on.
type Collector interface {
	Collect(ctx context.Context, t models.Target) ([]models.Metric, error)
}

func collectors(store Store) map[models.Kind]Collector {
	return map[models.Kind]Collector{
		models.KindICMP:   deviceCollector{},
		models.KindSNMP:   deviceCollector{},
		models.KindScript: deviceCollector{store: store},
	}
}
