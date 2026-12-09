CXX      ?= g++
CXXFLAGS ?= -std=c++17 -O2 -Wall -Wextra -Wpedantic
SRC      := src/ledger.cpp src/ui.cpp

all: finance

finance: $(SRC) src/main.cpp src/ledger.hpp src/ui.hpp
	$(CXX) $(CXXFLAGS) -o $@ $(SRC) src/main.cpp

test_ledger: $(SRC) tests/test_ledger.cpp src/ledger.hpp src/ui.hpp
	$(CXX) $(CXXFLAGS) -Isrc -o $@ $(SRC) tests/test_ledger.cpp

test: test_ledger finance
	./test_ledger
	sh tests/cli_test.sh ./finance

clean:
	rm -f finance test_ledger finance.exe test_ledger.exe

.PHONY: all test clean
