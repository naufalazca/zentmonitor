package topology

import (
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	"zentmonitor/models"
)

// CorrelationResult contains per-observation resolution updates and the
// deduplicated canonical topology edges derived from them.
type CorrelationResult struct {
	MatchUpdates []models.NeighborMatchUpdate
	Links        []models.TopologyLink
}

type targetIfRef struct {
	TargetID string
	IfIndex  string
}

type linkEndpoint struct {
	Kind    string
	ID      string
	IfIndex string
	IfKey   string
	IfName  string
	IfAlias string
}

type resolvedObs struct {
	Obs             models.DiscoveredNeighbor
	MatchedTargetID string
	MatchedIfIndex  string
	MatchMethod     string
	Confidence      string
	UnmanagedKey    string
	Local           linkEndpoint
	Remote          linkEndpoint
}

type linkAcc struct {
	link    models.TopologyLink
	seenSrc map[string]bool
}

// Correlate resolves raw neighbor observations against known targets,
// fingerprints, and interfaces, then merges bidirectional sightings into
// canonical interface-to-interface topology links while keeping parallel links
// separate.
func Correlate(
	targets []models.Target,
	fps []models.DeviceFingerprint,
	ifaces []models.DeviceInterface,
	neighbors []models.DiscoveredNeighbor,
) CorrelationResult {
	ifacesByTarget := make(map[string][]models.DeviceInterface)
	ifaceByTargetAndIdx := make(map[string]models.DeviceInterface)
	ifacesByMAC := make(map[string][]models.DeviceInterface)
	ipToIf := make(map[string]targetIfRef)
	for _, it := range ifaces {
		ifacesByTarget[it.TargetID] = append(ifacesByTarget[it.TargetID], it)
		ifaceByTargetAndIdx[it.TargetID+"\x00"+it.IfIndex] = it
		if mac := NormalizeMAC(it.MACAddress); mac != "" {
			ifacesByMAC[mac] = append(ifacesByMAC[mac], it)
		}
		for _, ip := range it.IPAddresses {
			normIP := ParseIPv4(ip)
			if normIP != "" {
				if _, exists := ipToIf[normIP]; !exists {
					ipToIf[normIP] = targetIfRef{TargetID: it.TargetID, IfIndex: it.IfIndex}
				}
			}
		}
	}

	targetByID := make(map[string]models.Target, len(targets))
	hostToTarget := make(map[string]string, len(targets))
	nameCandidates := make(map[string]map[string]bool)
	addName := func(raw, targetID string) {
		k := strings.ToLower(strings.TrimSpace(raw))
		if k == "" {
			return
		}
		if nameCandidates[k] == nil {
			nameCandidates[k] = map[string]bool{}
		}
		nameCandidates[k][targetID] = true
	}
	for _, t := range targets {
		targetByID[t.ID] = t
		addName(t.Name, t.ID)
		var cfg struct {
			Host string `json:"host"`
		}
		if len(t.Config) > 0 {
			_ = json.Unmarshal(t.Config, &cfg)
		}
		if ip := ParseIPv4(cfg.Host); ip != "" {
			if _, exists := hostToTarget[ip]; !exists {
				hostToTarget[ip] = t.ID
			}
		}
	}

	chassisToTarget := make(map[string]string, len(fps))
	fpByTarget := make(map[string]models.DeviceFingerprint, len(fps))
	for _, fp := range fps {
		fpByTarget[fp.TargetID] = fp
		addName(fp.SysName, fp.TargetID)
		if mac := NormalizeMAC(fp.ChassisID); mac != "" {
			if _, exists := chassisToTarget[mac]; !exists {
				chassisToTarget[mac] = fp.TargetID
			}
		}
	}

	uniqueNameToTarget := make(map[string]string, len(nameCandidates))
	for name, set := range nameCandidates {
		if len(set) == 1 {
			for id := range set {
				uniqueNameToTarget[name] = id
			}
		}
	}

	// Index identity clues per target so the reverse-sighting tie-breaker can
	// tell whether Target B's interface sees Target A.
	targetMACs := make(map[string]map[string]bool)
	targetIPs := make(map[string]map[string]bool)
	targetNames := make(map[string]map[string]bool)
	ensureSet := func(m map[string]map[string]bool, k string) map[string]bool {
		if m[k] == nil {
			m[k] = map[string]bool{}
		}
		return m[k]
	}
	for _, t := range targets {
		if n := strings.ToLower(strings.TrimSpace(t.Name)); n != "" {
			ensureSet(targetNames, t.ID)[n] = true
		}
		var cfg struct {
			Host string `json:"host"`
		}
		if len(t.Config) > 0 {
			_ = json.Unmarshal(t.Config, &cfg)
		}
		if ip := ParseIPv4(cfg.Host); ip != "" {
			ensureSet(targetIPs, t.ID)[ip] = true
		}
	}
	for _, fp := range fps {
		if n := strings.ToLower(strings.TrimSpace(fp.SysName)); n != "" {
			ensureSet(targetNames, fp.TargetID)[n] = true
		}
		if mac := NormalizeMAC(fp.ChassisID); mac != "" {
			ensureSet(targetMACs, fp.TargetID)[mac] = true
		}
	}
	for _, it := range ifaces {
		if mac := NormalizeMAC(it.MACAddress); mac != "" {
			ensureSet(targetMACs, it.TargetID)[mac] = true
		}
		for _, ip := range it.IPAddresses {
			if normIP := ParseIPv4(ip); normIP != "" {
				ensureSet(targetIPs, it.TargetID)[normIP] = true
			}
		}
	}

	obsByTargetIf := make(map[string][]models.DiscoveredNeighbor)
	for _, obs := range neighbors {
		key := obs.SourceTargetID + "\x00" + obs.LocalIfIndex
		obsByTargetIf[key] = append(obsByTargetIf[key], obs)
	}
	reverseSighting := func(remoteTargetID, remoteIfIndex, sourceTargetID string) bool {
		list := obsByTargetIf[remoteTargetID+"\x00"+remoteIfIndex]
		for _, rev := range list {
			if rev.RemoteMAC != "" && targetMACs[sourceTargetID][NormalizeMAC(rev.RemoteMAC)] {
				return true
			}
			if rev.RemoteIP != "" && targetIPs[sourceTargetID][ParseIPv4(rev.RemoteIP)] {
				return true
			}
			if rev.RemoteIdentity != "" && targetNames[sourceTargetID][strings.ToLower(strings.TrimSpace(rev.RemoteIdentity))] {
				return true
			}
		}
		return false
	}

	updates := make([]models.NeighborMatchUpdate, 0, len(neighbors))
	resolved := make([]resolvedObs, 0, len(neighbors))
	portEndpoints := make(map[string]map[string]bool)

	for _, obs := range neighbors {
		if _, exists := targetByID[obs.SourceTargetID]; !exists {
			continue
		}
		var matchedTargetID string
		var matchedIfIndex string
		method := "unmatched"
		confidence := "low"
		unmanagedKey := ""

		remMAC := NormalizeMAC(obs.RemoteMAC)
		remChassisMAC := NormalizeMAC(obs.RemoteChassisID)
		remIP := ParseIPv4(obs.RemoteIP)
		remIDLower := strings.ToLower(strings.TrimSpace(obs.RemoteIdentity))

		// Priority 1: Exact interface MAC match (solves MikroTik missing remote port name).
		if remMAC != "" {
			if best, ok := pickBestInterfaceByMAC(ifacesByMAC[remMAC], obs.SourceTargetID, reverseSighting); ok {
				matchedTargetID = best.TargetID
				matchedIfIndex = best.IfIndex
				method = "if_mac"
				confidence = "high"
			}
		}

		// Priority 2: Chassis MAC match (LLDP).
		if matchedTargetID == "" {
			for _, candidate := range []string{remChassisMAC, remMAC} {
				if candidate == "" {
					continue
				}
				tid, ok := chassisToTarget[candidate]
				if !ok || tid == obs.SourceTargetID {
					continue
				}
				matchedTargetID = tid
				matchedIfIndex = resolveRemoteInterface(obs, ifacesByTarget[tid])
				method = "chassis_mac"
				confidence = "high"
				break
			}
		}

		// Priority 3: Any-IP match (interface IP table first, then target config host).
		if matchedTargetID == "" && remIP != "" {
			if ref, ok := ipToIf[remIP]; ok && ref.TargetID != obs.SourceTargetID {
				matchedTargetID = ref.TargetID
				matchedIfIndex = resolveRemoteInterface(obs, ifacesByTarget[ref.TargetID])
				if matchedIfIndex == "" {
					matchedIfIndex = ref.IfIndex
				}
				method = "ip"
				confidence = "high"
			} else if tid, ok := hostToTarget[remIP]; ok && tid != obs.SourceTargetID {
				matchedTargetID = tid
				matchedIfIndex = resolveRemoteInterface(obs, ifacesByTarget[tid])
				method = "ip"
				confidence = "high"
			}
		}

		// Priority 4: Unique normalized sysName / target.Name match.
		if matchedTargetID == "" && remIDLower != "" {
			if tid, ok := uniqueNameToTarget[remIDLower]; ok && tid != obs.SourceTargetID {
				matchedTargetID = tid
				matchedIfIndex = resolveRemoteInterface(obs, ifacesByTarget[tid])
				method = "sysname"
				confidence = "medium"
			}
		}

		// Ignore self-loop observations that still slipped through.
		if matchedTargetID == obs.SourceTargetID {
			continue
		}

		var matchedPtr *string
		if matchedTargetID != "" {
			id := matchedTargetID
			matchedPtr = &id
		} else {
			unmanagedKey = buildUnmanagedKey(obs, remMAC, remIP, remIDLower)
		}

		if obs.ID != "" {
			updates = append(updates, models.NeighborMatchUpdate{
				ID:              obs.ID,
				MatchedTargetID: matchedPtr,
				MatchedIfIndex:  matchedIfIndex,
				MatchMethod:     method,
				Confidence:      confidence,
				UnmanagedKey:    unmanagedKey,
			})
		}

		localIface := ifaceByTargetAndIdx[obs.SourceTargetID+"\x00"+obs.LocalIfIndex]
		localName := obs.LocalIfName
		if localIface.Name != "" {
			localName = localIface.Name
		}
		localEP := linkEndpoint{
			Kind:    "target",
			ID:      obs.SourceTargetID,
			IfIndex: obs.LocalIfIndex,
			IfKey:   obs.LocalIfIndex,
			IfName:  localName,
			IfAlias: localIface.Alias,
		}

		var remoteEP linkEndpoint
		if matchedTargetID != "" {
			remIfName := firstNonEmpty(obs.RemotePortID, obs.RemotePortDesc)
			remIfAlias := ""
			remIfKey := NormalizePortName(remIfName)
			if matchedIfIndex != "" {
				remIfKey = matchedIfIndex
				if ri, ok := ifaceByTargetAndIdx[matchedTargetID+"\x00"+matchedIfIndex]; ok {
					if ri.Name != "" {
						remIfName = ri.Name
					}
					remIfAlias = ri.Alias
				}
			}
			remoteEP = linkEndpoint{
				Kind:    "target",
				ID:      matchedTargetID,
				IfIndex: matchedIfIndex,
				IfKey:   remIfKey,
				IfName:  remIfName,
				IfAlias: remIfAlias,
			}
		} else {
			remIfName := firstNonEmpty(obs.RemotePortID, obs.RemotePortDesc)
			remoteEP = linkEndpoint{
				Kind:   "unmanaged",
				ID:     unmanagedKey,
				IfKey:  NormalizePortName(remIfName),
				IfName: remIfName,
			}
		}

		portKey := obs.SourceTargetID + "\x00" + obs.LocalIfIndex
		if portEndpoints[portKey] == nil {
			portEndpoints[portKey] = map[string]bool{}
		}
		portEndpoints[portKey][remoteEP.Kind+":"+remoteEP.ID] = true

		resolved = append(resolved, resolvedObs{
			Obs:             obs,
			MatchedTargetID: matchedTargetID,
			MatchedIfIndex:  matchedIfIndex,
			MatchMethod:     method,
			Confidence:      confidence,
			UnmanagedKey:    unmanagedKey,
			Local:           localEP,
			Remote:          remoteEP,
		})
	}

	// Build canonical links. Process full observations (both interface keys known)
	// before half-known ones so an asymmetric reverse sighting merges into the
	// existing full link instead of creating a duplicate edge.
	sort.SliceStable(resolved, func(i, j int) bool {
		fullI := resolved[i].Local.IfKey != "" && resolved[i].Remote.IfKey != ""
		fullJ := resolved[j].Local.IfKey != "" && resolved[j].Remote.IfKey != ""
		if fullI != fullJ {
			return fullI
		}
		return protocolRank(resolved[i].Obs.Protocol) > protocolRank(resolved[j].Obs.Protocol)
	})

	accByKey := make(map[string]*linkAcc)
	now := time.Now()

	for _, r := range resolved {
		epA, epB := r.Local, r.Remote
		shared := len(portEndpoints[r.Obs.SourceTargetID+"\x00"+r.Obs.LocalIfIndex]) >= 2

		// Asymmetric merge: if this observation lacks remote interface info, look
		// for an already-created link between the same pair of nodes where this
		// observation's local endpoint matches either side.
		var targetAcc *linkAcc
		if epB.IfKey == "" && epB.Kind == "target" {
			targetAcc = findAsymmetricMatch(accByKey, epA, epB)
		}

		firstSeen := r.Obs.FirstSeenAt
		if firstSeen.IsZero() {
			firstSeen = now
		}
		lastSeen := r.Obs.LastSeenAt
		if lastSeen.IsZero() {
			lastSeen = now
		}
		state := r.Obs.State
		if state == "" {
			state = "active"
		}

		if targetAcc != nil {
			mergeIntoLink(&targetAcc.link, targetAcc.seenSrc, r.Obs, r.Confidence, shared, firstSeen, lastSeen, state)
			continue
		}

		src, dst := orderEndpoints(epA, epB)
		linkKey := buildLinkKey(src, dst)
		if existing, ok := accByKey[linkKey]; ok {
			mergeIntoLink(&existing.link, existing.seenSrc, r.Obs, r.Confidence, shared, firstSeen, lastSeen, state)
			// Fill any missing interface names/aliases learned from the reverse side.
			if existing.link.SourceIfName == "" && src.IfName != "" {
				existing.link.SourceIfName = src.IfName
			}
			if existing.link.SourceIfAlias == "" && src.IfAlias != "" {
				existing.link.SourceIfAlias = src.IfAlias
			}
			if existing.link.TargetIfName == "" && dst.IfName != "" {
				existing.link.TargetIfName = dst.IfName
			}
			if existing.link.TargetIfAlias == "" && dst.IfAlias != "" {
				existing.link.TargetIfAlias = dst.IfAlias
			}
			if existing.link.SourceIfIndex == "" && src.IfIndex != "" {
				existing.link.SourceIfIndex = src.IfIndex
			}
			if existing.link.TargetIfIndex == "" && dst.IfIndex != "" {
				existing.link.TargetIfIndex = dst.IfIndex
			}
			continue
		}

		accByKey[linkKey] = &linkAcc{
			link: models.TopologyLink{
				LinkKey:       linkKey,
				SourceKind:    src.Kind,
				SourceID:      src.ID,
				SourceIfIndex: src.IfIndex,
				SourceIfName:  src.IfName,
				SourceIfAlias: src.IfAlias,
				TargetKind:    dst.Kind,
				TargetID:      dst.ID,
				TargetIfIndex: dst.IfIndex,
				TargetIfName:  dst.IfName,
				TargetIfAlias: dst.IfAlias,
				Protocol:      r.Obs.Protocol,
				Bidirectional: false,
				Confidence:    r.Confidence,
				SharedSegment: shared,
				IsManual:      false,
				State:         state,
				FirstSeenAt:   firstSeen,
				LastSeenAt:    lastSeen,
			},
			seenSrc: map[string]bool{r.Obs.SourceTargetID: true},
		}
	}

	links := make([]models.TopologyLink, 0, len(accByKey))
	for _, acc := range accByKey {
		links = append(links, acc.link)
	}
	links = deduplicatePairLinks(links, ifaceByTargetAndIdx)
	sort.Slice(links, func(i, j int) bool {
		return links[i].LinkKey < links[j].LinkKey
	})

	return CorrelationResult{
		MatchUpdates: updates,
		Links:        links,
	}
}

func orderedNodePairKey(aKind, aID, bKind, bID string) string {
	kA := aKind + "\x00" + aID
	kB := bKind + "\x00" + bID
	if kA <= kB {
		return kA + "\x01" + kB
	}
	return kB + "\x01" + kA
}

func deduplicatePairLinks(
	links []models.TopologyLink,
	ifaceByTargetAndIdx map[string]models.DeviceInterface,
) []models.TopologyLink {
	if len(links) <= 1 {
		return links
	}

	physicalEndpointCount := func(l models.TopologyLink) int {
		count := 0
		if l.SourceKind == "target" && l.SourceIfIndex != "" {
			if iface, ok := ifaceByTargetAndIdx[l.SourceID+"\x00"+l.SourceIfIndex]; ok && isPhysicalEthernet(iface) {
				count++
			}
		}
		if l.TargetKind == "target" && l.TargetIfIndex != "" {
			if iface, ok := ifaceByTargetAndIdx[l.TargetID+"\x00"+l.TargetIfIndex]; ok && isPhysicalEthernet(iface) {
				count++
			}
		}
		return count
	}
	isDedicatedPhysicalLink := func(l models.TopologyLink) bool {
		return l.SourceKind == "target" && l.TargetKind == "target" && physicalEndpointCount(l) == 2
	}
	portNameCount := func(l models.TopologyLink) int {
		count := 0
		if strings.TrimSpace(l.SourceIfName) != "" {
			count++
		}
		if strings.TrimSpace(l.TargetIfName) != "" {
			count++
		}
		return count
	}

	groups := make(map[string][]models.TopologyLink)
	order := make([]string, 0)
	for _, l := range links {
		pk := orderedNodePairKey(l.SourceKind, l.SourceID, l.TargetKind, l.TargetID)
		if _, exists := groups[pk]; !exists {
			order = append(order, pk)
		}
		groups[pk] = append(groups[pk], l)
	}

	out := make([]models.TopologyLink, 0, len(links))
	for _, pk := range order {
		group := groups[pk]
		if len(group) == 1 {
			out = append(out, group[0])
			continue
		}

		sort.SliceStable(group, func(i, j int) bool {
			a, b := group[i], group[j]
			activeA := a.State != "stale"
			activeB := b.State != "stale"
			if activeA != activeB {
				return activeA
			}
			if a.Bidirectional != b.Bidirectional {
				return a.Bidirectional
			}
			physA := physicalEndpointCount(a)
			physB := physicalEndpointCount(b)
			if physA != physB {
				return physA > physB
			}
			prA := protocolRank(a.Protocol)
			prB := protocolRank(b.Protocol)
			if prA != prB {
				return prA > prB
			}
			pnA := portNameCount(a)
			pnB := portNameCount(b)
			if pnA != pnB {
				return pnA > pnB
			}
			cA := confidenceRank(a.Confidence)
			cB := confidenceRank(b.Confidence)
			if cA != cB {
				return cA > cB
			}
			return a.LinkKey < b.LinkKey
		})

		kept := []models.TopologyLink{group[0]}
		for _, cand := range group[1:] {
			distinctLAG := isDedicatedPhysicalLink(kept[0]) && isDedicatedPhysicalLink(cand)
			if distinctLAG {
				for _, existing := range kept {
					if cand.SourceIfIndex == existing.SourceIfIndex || cand.TargetIfIndex == existing.TargetIfIndex {
						distinctLAG = false
						break
					}
				}
			}
			if distinctLAG {
				kept = append(kept, cand)
				continue
			}
			if !cand.FirstSeenAt.IsZero() && (kept[0].FirstSeenAt.IsZero() || cand.FirstSeenAt.Before(kept[0].FirstSeenAt)) {
				kept[0].FirstSeenAt = cand.FirstSeenAt
			}
			if cand.LastSeenAt.After(kept[0].LastSeenAt) {
				kept[0].LastSeenAt = cand.LastSeenAt
			}
		}
		out = append(out, kept...)
	}
	return out
}

func pickBestInterfaceByMAC(
	candidates []models.DeviceInterface,
	sourceTargetID string,
	reverseSighting func(remoteTargetID, remoteIfIndex, sourceTargetID string) bool,
) (models.DeviceInterface, bool) {
	var filtered []models.DeviceInterface
	for _, c := range candidates {
		if c.TargetID == sourceTargetID {
			continue
		}
		filtered = append(filtered, c)
	}
	if len(filtered) == 0 {
		return models.DeviceInterface{}, false
	}
	sort.SliceStable(filtered, func(i, j int) bool {
		a, b := filtered[i], filtered[j]
		revA := reverseSighting(a.TargetID, a.IfIndex, sourceTargetID)
		revB := reverseSighting(b.TargetID, b.IfIndex, sourceTargetID)
		if revA != revB {
			return revA
		}
		physA := isPhysicalEthernet(a)
		physB := isPhysicalEthernet(b)
		if physA != physB {
			return physA
		}
		upA := a.OperStatus == 1
		upB := b.OperStatus == 1
		if upA != upB {
			return upA
		}
		idxA, errA := strconv.Atoi(a.IfIndex)
		idxB, errB := strconv.Atoi(b.IfIndex)
		if errA == nil && errB == nil {
			return idxA < idxB
		}
		return a.IfIndex < b.IfIndex
	})
	return filtered[0], true
}

func isPhysicalEthernet(it models.DeviceInterface) bool {
	if it.IfType != 6 { // ethernetCsmacd
		return false
	}
	n := strings.ToLower(strings.TrimSpace(it.Name))
	if strings.HasPrefix(n, "bridge") || strings.HasPrefix(n, "vlan") || strings.HasPrefix(n, "br-") {
		return false
	}
	d := strings.ToLower(strings.TrimSpace(it.Descr))
	if strings.HasPrefix(d, "bridge") || strings.HasPrefix(d, "vlan") {
		return false
	}
	return true
}

func resolveRemoteInterface(obs models.DiscoveredNeighbor, ifaces []models.DeviceInterface) string {
	candidates := []string{strings.TrimSpace(obs.RemotePortID), strings.TrimSpace(obs.RemotePortDesc)}
	for _, cand := range candidates {
		if cand == "" {
			continue
		}
		candNorm := NormalizePortName(cand)
		candMAC := NormalizeMAC(cand)
		for _, it := range ifaces {
			if strings.EqualFold(it.Name, cand) || strings.EqualFold(it.Descr, cand) {
				return it.IfIndex
			}
			if candNorm != "" && (NormalizePortName(it.Name) == candNorm || NormalizePortName(it.Descr) == candNorm) {
				return it.IfIndex
			}
			if candMAC != "" && NormalizeMAC(it.MACAddress) == candMAC {
				return it.IfIndex
			}
		}
	}
	return ""
}

func buildUnmanagedKey(obs models.DiscoveredNeighbor, remMAC, remIP, remIDLower string) string {
	if remMAC != "" {
		return "mac:" + remMAC
	}
	if remIP != "" {
		return "ip:" + remIP
	}
	if remIDLower != "" {
		return "id:" + remIDLower
	}
	return "obs:" + obs.ID
}

func orderEndpoints(a, b linkEndpoint) (linkEndpoint, linkEndpoint) {
	keyA := a.Kind + "\x00" + a.ID + "\x00" + a.IfKey
	keyB := b.Kind + "\x00" + b.ID + "\x00" + b.IfKey
	if keyA <= keyB {
		return a, b
	}
	return b, a
}

func buildLinkKey(src, dst linkEndpoint) string {
	return fmt.Sprintf("%s:%s:%s<->%s:%s:%s", src.Kind, src.ID, src.IfKey, dst.Kind, dst.ID, dst.IfKey)
}

func confidenceRank(c string) int {
	switch c {
	case "high":
		return 3
	case "medium":
		return 2
	default:
		return 1
	}
}

func findAsymmetricMatch(accByKey map[string]*linkAcc, localEP, remoteEP linkEndpoint) *linkAcc {
	for _, acc := range accByKey {
		l := acc.link
		// Case 1: existing link has remoteEP as source and localEP as target.
		if l.SourceKind == remoteEP.Kind && l.SourceID == remoteEP.ID &&
			l.TargetKind == localEP.Kind && l.TargetID == localEP.ID &&
			(localEP.IfIndex == "" || l.TargetIfIndex == localEP.IfIndex) {
			return acc
		}
		// Case 2: existing link has localEP as source and remoteEP as target.
		if l.SourceKind == localEP.Kind && l.SourceID == localEP.ID &&
			l.TargetKind == remoteEP.Kind && l.TargetID == remoteEP.ID &&
			(localEP.IfIndex == "" || l.SourceIfIndex == localEP.IfIndex) {
			return acc
		}
	}
	return nil
}

func mergeIntoLink(
	link *models.TopologyLink,
	seenSrc map[string]bool,
	obs models.DiscoveredNeighbor,
	confidence string,
	shared bool,
	firstSeen, lastSeen time.Time,
	state string,
) {
	if !seenSrc[obs.SourceTargetID] {
		seenSrc[obs.SourceTargetID] = true
		link.Bidirectional = true
	}
	if protocolRank(obs.Protocol) > protocolRank(link.Protocol) {
		link.Protocol = obs.Protocol
	}
	if confidenceRank(confidence) > confidenceRank(link.Confidence) {
		link.Confidence = confidence
	}
	if shared {
		link.SharedSegment = true
	}
	if state == "active" {
		link.State = "active"
	}
	if firstSeen.Before(link.FirstSeenAt) {
		link.FirstSeenAt = firstSeen
	}
	if lastSeen.After(link.LastSeenAt) {
		link.LastSeenAt = lastSeen
	}
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}
